/**
 * stage.js — the arrival stage: once a body's card opens, the free part of
 * the view shows two squares side by side, SPHEREx's own frame of its place
 * on the left and its 3-D portrait (portrait3d.js) on the right.
 *
 * The frame is the survey's real picture: a kept one for the challenge's
 * targets and the stamps baked for the nearest dwarfs and the brightest
 * small bodies, otherwise read live, as the front page's card does, cut to
 * a small window round the place, north up and east left, with orange marks
 * round the middle. While it is read, another survey's cutout of the same
 * window stands in, said to be that; if nothing covers the place, the
 * square says so.
 */
import { t, fmt, formatDay } from '../i18n.js';
import { searchFrames, groupVisits, toS3 } from '../catalog.js';
import { TangentGrid } from '../wcs.js';
import { loadStamp } from '../stamp.js';
import { paint, rampFromToken, sortedFinite, cutoutLimits, CUTOUT_SOFTENING } from '../render.js';
import { createPortrait } from './portrait3d.js';
import { stageLayout, frameWidth, visitCandidates, standInUrl } from './stagecalc.js';

/** The live frame's whole window: a tenth of a degree, 6′, as the front page's card. */
const FRAME_DEG = 0.1;
const FRAME_PX = 280;
/** The first window read, 2′: a third of the detector rows, so it comes in sooner. */
const FIRST_DEG = 2 / 60;
const FIRST_PX = 140;
/** How far from a moving body's day, days, a visit may be and still show it. */
const SAME_DAY = 1;
/**
 * How many visits are read at the same moment for the first picture. More
 * would only share one slow line between them: what decides the wait is
 * the bytes, and two reads already cover a visit that does not answer.
 */
const READ_AT_ONCE = 2;
const $ = (id) => document.getElementById(id);

/**
 * The stage over `canvas`. open(subject) shows it: subject is { name, ra,
 * dec, band, mjd?, kept? ({ src, band, iso, fovArcmin }), portrait (portraitOf's
 * settings, or null), map (an image, or null), honesty, numbers }; close()
 * puts it away; place() lays it out again after a resize.
 */
export function createStage(canvas) {
  const portraitCanvas = $('stage-portrait-canvas');
  // A GPU that cannot build the portrait leaves the stage its frame alone.
  let portrait = null;
  try { portrait = createPortrait(portraitCanvas); } catch { /* the frame alone */ }
  const live = $('stage-live');
  let ask = null;
  let subject = null;

  /** Where the squares stand: in the canvas's free part, left of the card and above the dock. */
  function place() {
    if (!subject) return;
    const c = canvas.getBoundingClientRect();
    const card = $('card').getBoundingClientRect();
    const right = c.width > 640 && !$('card').hidden ? c.right - card.left + 28 : 0;
    const bottom = c.bottom - $('dock').getBoundingClientRect().top + 16;
    // A body with no frame of its own (the Sun, a planet) has its portrait alone, in the middle.
    const frameShown = subject.ra != null;
    const withPortrait = Boolean(subject.portrait);
    const { size, frame, portrait: at } = stageLayout({ w: c.width, h: c.height, right, top: 16, bottom, both: frameShown && withPortrait });
    const spots = [['stage-frame', frameShown ? frame : null], ['stage-portrait', withPortrait ? (frameShown ? at : frame) : null]];
    for (const [id, spot] of spots) {
      const el = $(id);
      el.hidden = !spot;
      if (!spot) continue;
      el.style.inlineSize = `${size}px`;
      el.style.transform = `translate(${spot.x.toFixed(0)}px, ${spot.y.toFixed(0)}px)`;
    }
  }

  function caption(words) {
    $('stage-frame-top').textContent = words;
  }

  /** The kept frame of a target: its picture, its band and day. */
  function showKept(kept) {
    $('stage-frame-img').src = kept.src;
    $('stage-frame-img').hidden = false;
    live.hidden = true;
    $('stage-frame').dataset.state = 'shown';
    caption(t('stage.frameTop', { name: subject.short, band: kept.band, date: formatDay(new Date(`${kept.iso}Z`), { year: true }) }));
    writeFoot(kept.fovArcmin / 60);
  }

  function writeFoot(deg) {
    const { n, unit } = frameWidth(deg);
    $('stage-frame-foot').textContent = t('stage.frameFoot', { w: t(`stage.${unit}`, { n: fmt(n, unit === 'arcmin' ? 1 : 0) }) });
  }

  const candidates = (visits, mjd) => visitCandidates(visits, mjd, { count: READ_AT_ONCE, sameDay: SAME_DAY });

  /** Paint a stamp into the live canvas, sized to it, as survey cutouts are shown. */
  function paintStamp(stamp, px) {
    if (live.width !== px) {
      live.width = px;
      live.height = px;
    }
    const ctx = live.getContext('2d');
    const picture = ctx.createImageData(px, px);
    const { lo, hi } = cutoutLimits(sortedFinite(stamp.data));
    paint(picture, stamp.data, rampFromToken(document.documentElement, '--cmap-deep'), {
      lo, hi, stretch: 'asinh', softening: CUTOUT_SOFTENING, blankAlpha: 255, quality: stamp.quality,
    });
    ctx.putImageData(picture, 0, 0);
  }

  /**
   * The stand-in while the visit is read: the unWISE cutout of the same
   * window from the Legacy Surveys' cutout service, which answers in under a
   * second. Infrared like SPHEREx, but another survey, and said so.
   */
  function showStandIn(s) {
    const img = $('stage-standin');
    img.onload = () => {
      if (subject !== s || $('stage-frame').dataset.state !== 'reading') return;
      $('stage-frame').dataset.state = 'standin';
      caption(t('stage.standIn'));
    };
    img.src = standInUrl(s.ra, s.dec, FIRST_DEG);
  }

  /**
   * Read the frame live: the visits over the place from the frame index; the
   * first two read at once, each for a 2′ window round the place (a third of
   * the rows a 6′ window costs) and without the pipeline's flag plane (its
   * header, pointers and heap are as many bytes again), the first to arrive
   * shown and the other let go. Then the same visit is read again for the
   * whole 6′ window with its flagged pixels masked, behind the picture
   * already shown, and takes its place.
   */
  async function readLive(s, signal) {
    $('stage-frame-img').hidden = true;
    live.hidden = false;
    live.getContext('2d').clearRect(0, 0, live.width, live.height);
    $('stage-frame').dataset.state = 'reading';
    caption(t('stage.reading'));
    writeFoot(FIRST_DEG);
    showStandIn(s);
    try {
      const { frames } = await searchFrames({ ra: s.ra, dec: s.dec }, { signal });
      // A moving body is where it is only on its day: its visit in any band.
      let visits = groupVisits(frames, { ra: s.ra, dec: s.dec, band: s.mjd == null ? s.band : 'all' });
      if (!visits.length && s.mjd == null) visits = groupVisits(frames, { ra: s.ra, dec: s.dec });
      if (signal.aborted) return;
      const tries = candidates(visits, s.mjd);
      if (!tries.length) return say('none', t('stage.noFrames'));
      const first = await firstOf(tries, s, signal);
      if (signal.aborted) return;
      if (!first) return say('none', t('stage.failed'));
      paintStamp(first.stamp, FIRST_PX);
      $('stage-frame').dataset.state = 'shown';
      caption(t('stage.frameTopLive', {
        name: s.short, band: first.visit.band, date: formatDay(new Date(`${first.visit.iso}Z`), { year: true }), n: visits.length,
      }));
      // The whole window, from the same visit: its header is held, so only its rows are read.
      const wide = await loadStamp(toS3(first.visit.url), new TangentGrid(s.ra, s.dec, FRAME_DEG, FRAME_PX, FRAME_PX), { signal, minCoverage: 0.9 })
        .catch(() => null);
      if (signal.aborted || !wide) return;
      paintStamp(wide, FRAME_PX);
      writeFoot(FRAME_DEG);
    } catch {
      if (!signal.aborted) say('none', t('stage.failed'));
    }
  }

  function say(state, words) {
    $('stage-frame').dataset.state = state;
    caption(words);
  }

  /**
   * Whichever of the visits arrives first, read at the same moment, each on
   * its own leash: the rest are let go once one is in. Null if none could be.
   */
  function firstOf(tries, s, signal) {
    const grid = new TangentGrid(s.ra, s.dec, FIRST_DEG, FIRST_PX, FIRST_PX);
    const leashes = tries.map(() => new AbortController());
    const letGo = () => leashes.forEach((l) => l.abort());
    signal.addEventListener('abort', letGo, { once: true });
    return new Promise((done) => {
      let left = tries.length;
      tries.forEach((visit, k) => {
        loadStamp(toS3(visit.url), grid, { signal: leashes[k].signal, minCoverage: 0.9, flags: false })
          .then((stamp) => {
            if (!stamp) throw new Error('no cover');
            letGo();
            done({ stamp, visit });
          })
          .catch(() => {
            left -= 1;
            if (!left) done(null);
          });
      });
    });
  }

  return {
    open(s) {
      ask?.abort();
      subject = s;
      const stage = $('stage');
      stage.hidden = false;
      $('sky').dataset.stage = 'true';
      requestAnimationFrame(() => { stage.dataset.on = 'true'; });
      $('stage-portrait-honesty').textContent = s.honesty ?? '';
      $('stage-portrait-numbers').textContent = s.numbers ?? '';
      if (s.portrait && portrait) portrait.show(s.portrait, s.map);
      else portrait?.hide();
      place();
      if (s.ra == null) return;
      if (s.kept) showKept(s.kept);
      else {
        ask = new AbortController();
        readLive(s, ask.signal);
      }
    },
    close() {
      ask?.abort();
      ask = null;
      subject = null;
      portrait?.hide();
      const stage = $('stage');
      delete stage.dataset.on;
      delete $('sky').dataset.stage;
      stage.hidden = true;
    },
    place,
    isOpen: () => Boolean(subject),
    pause: () => portrait?.pause(),
    resume: () => portrait?.resume(),
  };
}
