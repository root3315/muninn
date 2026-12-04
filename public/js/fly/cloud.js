/**
 * cloud.js — the Sun's neighbourhood as a cloud of ultracool dwarfs, turned
 * round like a model on a table.
 *
 * Every dot is a real dwarf from the UltracoolSheet (tools/build-fly-dwarfs.mjs),
 * at its own distance, the scale true and linear. The dots keep one size on
 * the screen whatever their distance, so the depth is not told by size but
 * by the cloud turning: near and far dots slide past each other as the
 * camera goes round. What is here is the arithmetic for that: the packed
 * file, the colour of a spectral class, the camera's orbit and its flights,
 * and which ring names show at which range ("range" is the camera's
 * distance from the Sun). The page itself is fly.js's.
 *
 * Units are parsecs, axes ICRS, the Sun at the origin, as everywhere in the flight.
 */

/*
 * The packed file, little-endian, one record a dwarf: Float32 right
 * ascension and declination (degrees, J2000), Float32 distance (parsecs),
 * Uint8 spectral type in quarter subtypes (M0 = 0, L0 = 40, T0 = 80, Y0 =
 * 120), Uint8 how the distance is known (BASES), then Float32 proper motion
 * µα·cos δ and µδ (mas a year) and radial velocity (km/s), NaN where the
 * sheet has none.
 */
export const DWARF_BYTES = 26;
/** How a distance is known: by parallax, or estimated from the brightness in one band and the type. */
export const BASES = ['plx', 'W2', 'K', 'J'];

/**
 * Rows { ra, dec, pc, type, basis, pmra, pmdec, rv } into the packed file;
 * type is the sheet's number (M0 = 0, L0 = 10…), basis one of BASES; a
 * motion not known is NaN.
 */
export function packDwarfs(rows) {
  const out = new DataView(new ArrayBuffer(rows.length * DWARF_BYTES));
  rows.forEach((r, k) => {
    const o = k * DWARF_BYTES;
    out.setFloat32(o, r.ra, true);
    out.setFloat32(o + 4, r.dec, true);
    out.setFloat32(o + 8, r.pc, true);
    out.setUint8(o + 12, Math.max(0, Math.min(255, Math.round(r.type * 4))));
    out.setUint8(o + 13, Math.max(0, BASES.indexOf(r.basis)));
    out.setFloat32(o + 14, r.pmra, true);
    out.setFloat32(o + 18, r.pmdec, true);
    out.setFloat32(o + 22, r.rv, true);
  });
  return new Uint8Array(out.buffer);
}

/**
 * The packed file read back: `pos` three numbers a dwarf (ICRS parsecs from
 * the Sun), `pc` its distance, `type` the sheet's number,
 * `basis` an index into BASES, `pm` two numbers a dwarf (mas a year, NaN
 * for none), `rv` its radial velocity (km/s, NaN for none).
 */
export function readDwarfs(buffer) {
  const view = new DataView(buffer);
  const count = Math.floor(buffer.byteLength / DWARF_BYTES);
  const pos = new Float32Array(count * 3);
  const pc = new Float32Array(count);
  const type = new Float32Array(count);
  const basis = new Uint8Array(count);
  const pm = new Float32Array(count * 2);
  const rv = new Float32Array(count);
  const D2R = Math.PI / 180;
  for (let k = 0; k < count; k++) {
    const o = k * DWARF_BYTES;
    const ra = view.getFloat32(o, true) * D2R;
    const dec = view.getFloat32(o + 4, true) * D2R;
    const d = view.getFloat32(o + 8, true);
    const cd = Math.cos(dec);
    pos[k * 3] = d * cd * Math.cos(ra);
    pos[k * 3 + 1] = d * cd * Math.sin(ra);
    pos[k * 3 + 2] = d * Math.sin(dec);
    pc[k] = d;
    type[k] = view.getUint8(o + 12) / 4;
    basis[k] = view.getUint8(o + 13);
    pm[k * 2] = view.getFloat32(o + 14, true);
    pm[k * 2 + 1] = view.getFloat32(o + 18, true);
    rv[k] = view.getFloat32(o + 22, true);
  }
  return { count, pos, pc, type, basis, pm, rv };
}

/* ---- colour by spectral class ------------------------------------------- */

/**
 * The classes' colours, warm to cold: M orange, L red, T magenta, Y violet.
 * Each is the colour at its class's middle; across a boundary (L0 at 10, T0
 * at 20, Y0 at 30) one blends into the next over three subtypes.
 */
export const CLASS_INK = { M: [1, 0.66, 0.4], L: [1, 0.36, 0.28], T: [0.92, 0.36, 0.66], Y: [0.62, 0.45, 1] };
const RAMP = [CLASS_INK.M, CLASS_INK.L, CLASS_INK.T, CLASS_INK.Y];
const BLEND = 3;

/** A dwarf's colour from its type number. */
export function typeColour(type) {
  let out = RAMP[0];
  for (let b = 1; b < RAMP.length; b++) {
    const x = (type - (b * 10 - BLEND / 2)) / BLEND;
    if (x <= 0) break;
    const k = Math.min(1, x);
    out = out.map((c, j) => c + (RAMP[b][j] - c) * k);
  }
  return [...out];
}

/* ---- one dwarf, close up -------------------------------------------------- */

/*
 * Close to a dwarf the flight draws it as a sphere, from its type alone:
 * nothing here is an image of it. Every brown dwarf is about Jupiter's size,
 * whatever its mass, because the matter in it is held up by degenerate
 * electrons: a tenth of the Sun's radius stands for them all.
 */
export const DWARF_RADIUS_RSUN = 0.1;

/*
 * Temperature from spectral type: Filippazzo et al. 2015 (ApJ 810, 158),
 * table 10, the polynomial for field dwarfs from M6 to T9 (type numbers 6 to
 * 29), scatter 113 K. Outside that range it is not extrapolated: an earlier
 * type is given M6's, and a Y dwarf only "colder than T9's".
 */
const TEFF_POLY = [4747, -700.5, 115.5, -11.91, 0.6318, -0.01606, 0.0001546];
export const TEFF_TYPES = [6, 29];

/** { kelvin, below }: the relation's temperature, and whether the dwarf is colder than it reaches (a Y dwarf). */
export function teffOf(type) {
  const x = Math.max(TEFF_TYPES[0], Math.min(TEFF_TYPES[1], type));
  const kelvin = TEFF_POLY.reduceRight((acc, c) => acc * x + c, 0);
  return { kelvin, below: type > TEFF_TYPES[1] };
}

/**
 * The colour a dwarf at `kelvin` is drawn in visible light: a blackbody's
 * hue (Helland's fit to the blackbody colours, which stays red below
 * 1000 K), dimmed as the dwarf gets colder, since a T or Y dwarf gives out
 * almost all its light in the infrared and barely glows to the eye.
 */
export function dwarfInk(kelvin) {
  const t = kelvin / 100;
  const g = Math.max(0, Math.min(255, 99.4708 * Math.log(t) - 161.1196)) / 255;
  const b = t <= 19 ? 0 : Math.max(0, Math.min(255, 138.5177 * Math.log(t - 10) - 305.0448)) / 255;
  const glow = Math.max(0.12, Math.min(1, (kelvin - 400) / 1800));
  return [1, g, b].map((c) => c * glow);
}

const KM_PER_PC = 3.0856775814913673e13;
const S_PER_YR = 3.15576e7;
const MAS = Math.PI / 180 / 3.6e6;

/**
 * A dwarf's velocity, parsecs a year: across the sky from its proper motion
 * at its distance, and along the line of sight from its radial velocity
 * where that is known (NaN leaves it out).
 */
export function dwarfVelocity(pos, pmra, pmdec, rvKms) {
  const d = Math.hypot(...pos);
  const ra = Math.atan2(pos[1], pos[0]);
  const dec = Math.asin(pos[2] / d);
  const east = [-Math.sin(ra), Math.cos(ra), 0];
  const north = [-Math.sin(dec) * Math.cos(ra), -Math.sin(dec) * Math.sin(ra), Math.cos(dec)];
  const radial = Number.isFinite(rvKms) ? (rvKms * S_PER_YR) / KM_PER_PC : 0;
  return [0, 1, 2].map((j) => d * MAS * (pmra * east[j] + pmdec * north[j]) + radial * (pos[j] / d));
}

/**
 * Where the camera comes to rest by a dwarf at `p`, `stop` from it: on the
 * far side from the Sun and turned `angle` off the Sun's line, so that,
 * looking at the dwarf, the Sun is in view `angle` beside it. `side` is a
 * unit vector across the line of sight, saying which way. Returns { eye, F }.
 */
export function arrivalView(p, stop, angle, side) {
  const out = unit(p);
  const back = out.map((c, j) => c * Math.cos(angle) + side[j] * Math.sin(angle));
  return { eye: p.map((c, j) => c + back[j] * stop), F: back.map((c) => -c) };
}

/* ---- what shows at which range ------------------------------------------ */

/** The rings round the Sun in the Galaxy's plane, light years. */
export const RINGS_LY = [25, 50, 100, 250, 1000, 10000];

/**
 * How strongly a ring's name shows, 0 to 1: only while the camera is
 * between 0.7 and 12 times the ring's radius from the Sun, where the ring is
 * neither a speck round the Sun (at 12 times it is still some sixty pixels
 * across its radius) nor bigger than the view. It fades over a tenth either
 * side rather than blinking.
 */
export function ringLabelAlpha(range, radius) {
  const x = Math.log(range / radius);
  const edge = Math.log(1.1);
  const inner = (x - Math.log(0.7)) / edge;
  const outer = (Math.log(12) - x) / edge;
  return Math.max(0, Math.min(1, inner, outer));
}

/**
 * Which of a ring's sample points to name it at, given each one's score
 * (higher is better, -Infinity where it is off the screen): the best, unless
 * the one chosen before is still on screen and within `margin` of it, so the
 * name does not hop between two near-equal places. -1 for none.
 */
export function pickRingSample(scores, previous, margin) {
  let best = -1;
  for (let s = 0; s < scores.length; s++) if (scores[s] > -Infinity && (best < 0 || scores[s] > scores[best])) best = s;
  if (best < 0) return -1;
  if (previous >= 0 && scores[previous] > -Infinity && scores[best] - scores[previous] < margin) return previous;
  return best;
}

/** A dot's size, CSS pixels, by range: larger among the dwarfs, smaller once they are one cloud. */
export function dwarfPointPx(range) {
  return range < 300 ? 6.5 : range < 2000 ? 4 : 2.4;
}

const smooth = (a, b, x) => {
  const k = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

/**
 * How bright the whole cloud is drawn, by range: out from the Sun's own
 * system it comes in, and from the Milky Way's scale, where it is a speck by
 * the Sun, it fades to almost nothing.
 */
export function dwarfLayerGain(range) {
  return smooth(1, 4, range) * (1 - 0.985 * smooth(1500, 12000, range));
}

/* ---- the camera's orbit ------------------------------------------------- */

/** Pitch stops short of straight down or up, where the screen's up would be undefined. */
export const PITCH_LIMIT = 1.5;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => {
  const l = Math.hypot(...a) || 1;
  return a.map((c) => c / l);
};

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * The Galaxy's frame made exactly square: the pole, and in the plane `x`
 * away from the centre and `y` along the rotation. The IAU's pole and Sgr A*
 * are not quite at right angles, and an orbit on axes that are not would
 * not keep its distance.
 */
function planeAxes({ out, pole }) {
  const z = unit(pole);
  const x = unit(out.map((c, j) => c - z[j] * dot(out, z)));
  return { x, y: cross(x, z), z };
}

/**
 * Where the camera stands for an orbit { focus, yaw, pitch, dist } in the
 * Galaxy's frame (galaxy.js: out, along, pole): yaw 0 on the side away from
 * the Galactic Centre, pitch up from the Galaxy's plane toward its north
 * pole. Returns { eye, F, U }: it looks at the focus, the pole up the screen.
 */
export function orbitPose(frame, { focus, yaw, pitch, dist }) {
  const { x, y, z } = planeAxes(frame);
  const cp = Math.cos(pitch);
  const back = [0, 1, 2].map((j) => cp * (Math.cos(yaw) * x[j] + Math.sin(yaw) * y[j]) + Math.sin(pitch) * z[j]);
  const F = back.map((c) => -c);
  const U = unit(z.map((c, j) => c - F[j] * dot(z, F)));
  return { eye: focus.map((c, j) => c + back[j] * dist), F, U };
}

/** The orbit that puts a camera at `eye`, looking along `F`, `dist` from what it looks at. */
export function orbitOfView(frame, eye, F, dist) {
  const { x, y, z } = planeAxes(frame);
  const back = unit(F).map((c) => -c);
  return {
    focus: eye.map((c, j) => c + F[j] * dist),
    yaw: Math.atan2(dot(back, y), dot(back, x)),
    pitch: Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, Math.asin(Math.max(-1, Math.min(1, dot(back, z)))))),
    dist,
  };
}

/** An angle's shortest way to another, in (−π, π]. */
export function angleBetween(from, to) {
  const d = (to - from) % (2 * Math.PI);
  return d > Math.PI ? d - 2 * Math.PI : d <= -Math.PI ? d + 2 * Math.PI : d;
}

const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const span = (x, a, b) => easeInOut(Math.max(0, Math.min(1, (x - a) / (b - a))));

/**
 * Where a flight of the orbit is a share `x` of the way through: { focus,
 * dist }. The distance goes in log terms, so a flight across many powers of
 * ten feels even. Coming closer, the focus moves first and the distance
 * closes from 15 % of the way; going out, the camera pulls back first and
 * the focus moves from 35 %.
 */
export function flightAt(from, to, x) {
  const closer = to.dist < from.dist;
  const f = closer ? span(x, 0, 0.6) : span(x, 0.35, 1);
  const d = closer ? span(x, 0.15, 1) : span(x, 0, 0.67);
  return {
    focus: from.focus.map((c, j) => c + (to.focus[j] - c) * f),
    dist: Math.exp(Math.log(from.dist) + (Math.log(to.dist) - Math.log(from.dist)) * d),
  };
}

/**
 * The distance an orbit stops from a dwarf it flies to: near enough that its
 * neighbours spread out round it, never nearer than 3.5 parsecs.
 */
export const stopFor = (pc) => Math.max(3.5, pc * 0.0025);

/* ---- picking ---------------------------------------------------------------- */

/**
 * The nearest of `count` points to (px, py) on the screen, within `radius`
 * pixels: `at(k)` says where point k is, or null where it is not on screen.
 * Returns its index, or -1.
 */
export function nearestOnScreen(count, at, px, py, radius) {
  let best = -1;
  let bestD = radius * radius;
  for (let k = 0; k < count; k++) {
    const p = at(k);
    if (!p) continue;
    const d = (p.x - px) ** 2 + (p.y - py) ** 2;
    if (d <= bestD) { bestD = d; best = k; }
  }
  return best;
}
