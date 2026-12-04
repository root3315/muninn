/**
 * stage.js — the arrival stage: once a body's card opens, the free part of
 * the view shows two squares side by side, SPHEREx's own frame of its place
 * on the left and its 3-D portrait (portrait3d.js) on the right.
 *
 * The frame is the survey's real picture: a kept one for the challenge's
 * targets (img/fields), otherwise read live, as the front page's card does:
 * the visits over the place from the frame index, the one nearest the day
 * asked for (a moving body's) or the first, cut to a small window round the
 * place, north up and east left, with orange marks round the middle. While
 * it is read the square says so; if nothing covers the place, it says that.
 */
import { t, fmt, formatDay } from '../i18n.js';
import { searchFrames, groupVisits, toS3 } from '../catalog.js';
import { TangentGrid } from '../wcs.js';
import { loadStamp } from '../stamp.js';
import { paint, rampFromToken, sortedFinite, limitsFromSorted } from '../render.js';
import { createPortrait } from './portrait3d.js';
import { stageLayout, frameWidth } from './stagecalc.js';

/** The live frame's window: a tenth of a degree, 6′, as the front page's card. */
const FRAME_DEG = 0.1;
const FRAME_PX = 280;
/** How far from a moving body's day, days, a visit may be and still show it. */
const SAME_DAY = 1;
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

  /** The nearest visit to a day (a moving body's), or the first. */
  const pickVisit = (visits, mjd) => (mjd == null ? visits[0]
    : visits.reduce((best, v) => (Math.abs(v.mjd - mjd) < Math.abs(best.mjd - mjd) ? v : best), visits[0]));

  /** Read the frame live: the visits over the place, one of them cut to the window. */
  async function readLive(s, signal) {
    $('stage-frame-img').hidden = true;
    live.hidden = false;
    live.getContext('2d').clearRect(0, 0, FRAME_PX, FRAME_PX);
    $('stage-frame').dataset.state = 'reading';
    caption(t('stage.reading'));
    writeFoot(FRAME_DEG);
    try {
      const { frames } = await searchFrames({ ra: s.ra, dec: s.dec }, { signal });
      // A moving body is where it is only on its day: its visit in any band.
      let visits = groupVisits(frames, { ra: s.ra, dec: s.dec, band: s.mjd == null ? s.band : 'all' });
      if (!visits.length) visits = groupVisits(frames, { ra: s.ra, dec: s.dec });
      if (signal.aborted) return;
      if (!visits.length) {
        $('stage-frame').dataset.state = 'none';
        caption(t('stage.noFrames'));
        return;
      }
      const grid = new TangentGrid(s.ra, s.dec, FRAME_DEG, FRAME_PX, FRAME_PX);
      const first = pickVisit(visits, s.mjd);
      // A moving body is between the marks only on its own day: no other visit will do.
      const tries = s.mjd == null ? [first, ...visits.filter((v) => v !== first)].slice(0, 3)
        : visits.filter((v) => Math.abs(v.mjd - s.mjd) <= SAME_DAY).slice(0, 3);
      if (!tries.length) {
        $('stage-frame').dataset.state = 'none';
        caption(t('stage.noFrames'));
        return;
      }
      for (const visit of tries) {
        const stamp = await loadStamp(toS3(visit.url), grid, { signal, minCoverage: 0.9 }).catch(() => null);
        if (signal.aborted) return;
        if (!stamp) continue;
        const ctx = live.getContext('2d');
        const picture = ctx.createImageData(FRAME_PX, FRAME_PX);
        const { lo, hi } = limitsFromSorted(sortedFinite(stamp.data));
        paint(picture, stamp.data, rampFromToken(document.documentElement, '--cmap-deep'), {
          lo, hi, stretch: 'asinh', blankAlpha: 255, quality: stamp.quality,
        });
        ctx.putImageData(picture, 0, 0);
        $('stage-frame').dataset.state = 'shown';
        caption(t('stage.frameTopLive', {
          name: s.short, band: visit.band, date: formatDay(new Date(`${visit.iso}Z`), { year: true }), n: visits.length,
        }));
        return;
      }
      $('stage-frame').dataset.state = 'none';
      caption(t('stage.failed'));
    } catch {
      if (signal.aborted) return;
      $('stage-frame').dataset.state = 'none';
      caption(t('stage.failed'));
    }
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
