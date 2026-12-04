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
 * 120), Uint8 how the distance is known (BASES).
 */
export const DWARF_BYTES = 14;
/** How a distance is known: by parallax, or estimated from the brightness in one band and the type. */
export const BASES = ['plx', 'W2', 'K', 'J'];

/** Rows { ra, dec, pc, type, basis } into the packed file; type is the sheet's number (M0 = 0, L0 = 10…), basis one of BASES. */
export function packDwarfs(rows) {
  const out = new DataView(new ArrayBuffer(rows.length * DWARF_BYTES));
  rows.forEach((r, k) => {
    const o = k * DWARF_BYTES;
    out.setFloat32(o, r.ra, true);
    out.setFloat32(o + 4, r.dec, true);
    out.setFloat32(o + 8, r.pc, true);
    out.setUint8(o + 12, Math.max(0, Math.min(255, Math.round(r.type * 4))));
    out.setUint8(o + 13, Math.max(0, BASES.indexOf(r.basis)));
  });
  return new Uint8Array(out.buffer);
}

/**
 * The packed file read back: `pos` three numbers a dwarf (ICRS parsecs from
 * the Sun), `pc` its distance, `type` the sheet's number,
 * `basis` an index into BASES.
 */
export function readDwarfs(buffer) {
  const view = new DataView(buffer);
  const count = Math.floor(buffer.byteLength / DWARF_BYTES);
  const pos = new Float32Array(count * 3);
  const pc = new Float32Array(count);
  const type = new Float32Array(count);
  const basis = new Uint8Array(count);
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
  }
  return { count, pos, pc, type, basis };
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
