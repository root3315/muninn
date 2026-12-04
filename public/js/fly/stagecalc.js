/**
 * stagecalc.js — the arithmetic of the arrival stage: what a body's 3-D
 * portrait is set from, and where the stage's two squares stand.
 *
 * A portrait (portrait3d.js) is drawn from a handful of numbers: the kind of
 * body, its temperature, how deep its methane band would be, how bright it
 * is drawn, and a seed so no two look alike. Nothing in it is an image: the
 * captions say what it is drawn from.
 */

/** The kinds a portrait can be: they pick the shader's branch. */
export const PORTRAIT_KINDS = ['dwarf', 'star', 'rock', 'comet', 'planet', 'galaxy', 'plain'];

/** Turning speeds, radians a second: a sphere turns in about ninety seconds, a rock tumbles faster. */
export const SPIN = { sphere: 0.07, rock: 0.16, galaxy: 0.12 };

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const mix = (a, b, k) => a.map((c, j) => c + (b[j] - c) * k);

/**
 * A brown dwarf's own colour by temperature: dark plum at 350 K, wine red
 * at 825 K, ember orange at 1,300 K and above. Y dwarfs come out violet-plum
 * and late L dwarfs orange.
 */
export function dwarfBase(kelvin) {
  const t = clamp01((kelvin - 350) / 950);
  const plum = [0.24, 0.12, 0.26];
  const wine = [0.5, 0.15, 0.2];
  const ember = [0.92, 0.38, 0.14];
  return t < 0.5 ? mix(plum, wine, t / 0.5) : mix(wine, ember, (t - 0.5) / 0.5);
}

/**
 * How deep a dwarf's methane band is drawn, 0 to 1: from a measured index
 * (1 − index / 0.6), or, with none, deep for T4 and later and shallow before.
 */
export function methaneDepth(type, index = null) {
  if (Number.isFinite(index)) return clamp01(1 - index / 0.6);
  return type >= 24 ? 0.75 : 0.1;
}

/** A seed in [0, 1) from a name, so the same body always gets the same pattern. */
export function seedOf(text) {
  let h = 2166136261;
  for (const ch of String(text)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

/**
 * A cool or ordinary star's colour by temperature, for its portrait: deep
 * orange at 2,600 K through pale orange at 5,000 K to white at 7,000 K and
 * pale blue beyond.
 */
export function starInk(kelvin) {
  const stops = [[2600, [1, 0.45, 0.18]], [5000, [1, 0.78, 0.52]], [7000, [1, 0.97, 0.92]], [12000, [0.72, 0.82, 1]]];
  if (kelvin <= stops[0][0]) return [...stops[0][1]];
  for (let k = 1; k < stops.length; k++) {
    const [t1, c1] = stops[k];
    const [t0, c0] = stops[k - 1];
    if (kelvin <= t1) return mix(c0, c1, (kelvin - t0) / (t1 - t0));
  }
  return [...stops.at(-1)[1]];
}

/**
 * A portrait's settings: { kind, kelvin, methane, base, rim, glow, glowStrength,
 * spin, seed } for `body` = { kind, kelvin?, type?, ink?, name }.
 */
export function portraitOf(body) {
  const seed = seedOf(body.name);
  const kelvin = body.kelvin ?? 800;
  if (body.kind === 'dwarf') {
    const base = dwarfBase(kelvin);
    const t = clamp01((kelvin - 350) / 950);
    return {
      kind: 'dwarf', kelvin, methane: methaneDepth(body.type ?? 30), base, seed, spin: SPIN.sphere,
      rim: mix([0.55, 0.3, 0.9], [1, 0.55, 0.25], t), glow: mix([0.45, 0.1, 0.4], [1, 0.45, 0.15], t), glowStrength: 0.25 + 0.4 * t,
    };
  }
  if (body.kind === 'star') {
    const base = body.ink ?? starInk(kelvin);
    return { kind: 'star', kelvin, methane: 0, base, seed, spin: SPIN.sphere, rim: base, glow: base, glowStrength: 0.9 };
  }
  if (body.kind === 'rock' || body.kind === 'comet') {
    return {
      kind: body.kind, kelvin, methane: 0, base: [0.44, 0.41, 0.37], seed, spin: SPIN.rock, rim: [0, 0, 0],
      glow: body.kind === 'comet' ? [0.35, 0.95, 0.8] : [0, 0, 0], glowStrength: body.kind === 'comet' ? 1.5 : 0,
    };
  }
  if (body.kind === 'planet') {
    const base = body.ink ?? [0.7, 0.7, 0.7];
    return { kind: 'planet', kelvin, methane: 0, base, seed, spin: SPIN.sphere, rim: body.air ?? [0.3, 0.35, 0.45], glow: base, glowStrength: 0.12 };
  }
  if (body.kind === 'galaxy') {
    return { kind: 'galaxy', kelvin, methane: 0, base: [0.8, 0.85, 1], seed, spin: SPIN.galaxy, rim: [0, 0, 0], glow: [0, 0, 0], glowStrength: 0 };
  }
  return { kind: 'plain', kelvin, methane: 0, base: [0.45, 0.5, 0.6], seed, spin: SPIN.sphere, rim: [0.45, 0.55, 0.7], glow: [0.45, 0.55, 0.7], glowStrength: 0.18 };
}

/**
 * Where the stage's squares stand in the free part of the view, CSS pixels:
 * the canvas `w` × `h` less `right` (the card's width, and a margin) and
 * `bottom` (the dock). Two equal squares side by side 40 px apart,
 * vertically centred, each 150 to 380 px, no more than 42 % of the height
 * nor half the free width; at 900 px wide or less, the frame alone.
 * Returns { size, frame: { x, y }, portrait: { x, y } | null }.
 */
export function stageLayout({ w, h, right = 0, top = 0, bottom = 0, both = true }) {
  const GAP = 40;
  const pair = both && w > 900;
  const freeW = Math.max(0, w - right);
  const freeH = Math.max(0, h - top - bottom);
  const size = Math.round(Math.max(150, Math.min(380, 0.42 * h, pair ? (freeW - GAP) / 2 - 28 : freeW - 56)));
  const span = pair ? size * 2 + GAP : size;
  const x = Math.max(8, (freeW - span) / 2);
  const y = Math.max(top + 8, top + (freeH - size) / 2);
  return { size, frame: { x, y }, portrait: pair ? { x: x + size + GAP, y } : null };
}

/** A frame's width in words' numbers: { n, unit } in arcseconds, or arcminutes once it is 3′ or more. */
export function frameWidth(deg) {
  const arcsec = deg * 3600;
  return arcsec >= 180 ? { n: Math.round((arcsec / 60) * 10) / 10, unit: 'arcmin' } : { n: Math.round(arcsec), unit: 'arcsec' };
}

/**
 * The visits to read first for a place: for a fixed one the first `count`
 * (the frame index lists them oldest first); for a moving body, only those
 * within `sameDay` days of its day, nearest first, since on any other it is
 * not between the marks. `visits` have { mjd }.
 */
export function visitCandidates(visits, mjd, { count = 4, sameDay = 1 } = {}) {
  if (mjd == null) return visits.slice(0, count);
  return visits.filter((v) => Math.abs(v.mjd - mjd) <= sameDay)
    .sort((a, b) => Math.abs(a.mjd - mjd) - Math.abs(b.mjd - mjd)).slice(0, count);
}

/**
 * The Legacy Surveys' unWISE cutout of a window `deg` wide round (ra, dec):
 * the stand-in shown, and said to be unWISE, while SPHEREx's visit is read.
 */
export function standInUrl(ra, dec, deg, px = 128) {
  const p = new URLSearchParams({
    ra: ra.toFixed(5), dec: dec.toFixed(5), layer: 'unwise-neo7', pixscale: ((deg * 3600) / px).toFixed(3), size: String(px),
  });
  return `https://www.legacysurvey.org/viewer/jpeg-cutout?${p}`;
}
