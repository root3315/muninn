/**
 * galaxy.js — the Milky Way from outside, as a model, to say where the Sun is.
 *
 * Nobody has a picture of our galaxy from outside, and the stars this flight
 * draws reach a few hundred parsecs: a speck against a disc thirty
 * kiloparsecs across. So beyond them the page draws a model, and says so:
 * points scattered by the shape astronomers measure, not stars.
 *
 *   · the disc   — exponential, scale length 2.6 kpc, scale height 0.3 kpc
 *                  (Bland-Hawthorn & Gerhard 2016)
 *   · the bar    — 5 kpc half-length, 27° from the Sun–centre line (same)
 *   · the bulge  — a spheroid of about 0.7 kpc
 *   · the arms   — four logarithmic spirals of 12° pitch, trailing the
 *                  rotation; the Sagittarius–Carina arm inside the Sun and
 *                  Perseus outside (Reid et al. 2019 place them at 6.6 and
 *                  9.9 kpc in the Sun's direction), and the Local arm the
 *                  Sun sits on, shorter and fainter
 *   · the Sun    — 8.2 kpc from the centre, in the plane
 *
 * Positions are ICRS parsecs with the Sun at the origin, like every other
 * thing in the flight, so the model and the real stars share one space.
 */

/** The Sun's distance from the Galactic Centre, parsecs. */
export const R0_PC = 8200;

const DISC_SCALE = 2600;
const DISC_HEIGHT = 300;
const DISC_EDGE = 16000;
const BAR_HALF = 5000;
const BAR_ANGLE = (27 * Math.PI) / 180;
const BULGE = 700;
const PITCH = Math.tan((12 * Math.PI) / 180);
/** The arms' radii where they cross the Sun's direction (θ = 0), parsecs. */
const ARMS = [4700, 6600, 9900, 13000];
/** The Local arm: through the Sun, short. */
const LOCAL = { r: 8400, from: -0.5, to: 0.45 };

const ARM_INK = [0.62, 0.74, 1];
const DISC_INK = [0.92, 0.86, 0.74];
const CORE_INK = [1, 0.84, 0.58];

/** A seeded generator, so the model is the same on every visit. */
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Two independent standard normals from two uniforms (Box–Muller). */
function normals(rnd) {
  const u = Math.max(1e-12, rnd());
  const v = rnd();
  const m = Math.sqrt(-2 * Math.log(u));
  return [m * Math.cos(2 * Math.PI * v), m * Math.sin(2 * Math.PI * v)];
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => {
  const l = Math.hypot(...a);
  return a.map((c) => c / l);
};

/**
 * The Galaxy's frame in ICRS: `out` from the centre toward the Sun, `along`
 * the direction of rotation at the Sun (Galactic longitude 90°), `pole` its
 * north pole; `centre` where the centre is, parsecs from the Sun.
 */
export function galacticFrame(gcDir, pole) {
  const towardCentre = unit(gcDir);
  const north = unit(pole);
  return {
    out: towardCentre.map((c) => -c),
    along: unit(cross(north, towardCentre)),
    pole: north,
    centre: towardCentre.map((c) => c * R0_PC),
  };
}

/**
 * The model as points: { pos, col } Float32Arrays, three numbers a point,
 * `n` points in all. `a` and `b` are a point's place in the plane (a toward
 * the Sun from the centre, b along the rotation), `h` its height.
 */
export function milkyWay(frame, n = 60000, seed = 20261204) {
  const rnd = seeded(seed);
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const put = (k, a, b, h, ink, gain) => {
    for (let j = 0; j < 3; j++) {
      pos[k * 3 + j] = frame.centre[j] + a * frame.out[j] + b * frame.along[j] + h * frame.pole[j];
      col[k * 3 + j] = ink[j] * gain;
    }
  };
  for (let k = 0; k < n; k++) {
    const pick = rnd();
    const [g1, g2] = normals(rnd);
    const [g3] = normals(rnd);
    if (pick < 0.12) {
      // The bulge: round, warm.
      put(k, g1 * BULGE, g2 * BULGE, g3 * BULGE * 0.8, CORE_INK, 1);
    } else if (pick < 0.22) {
      // The bar: long along its own axis, at its angle to the Sun–centre line.
      const x = (rnd() * 2 - 1) * BAR_HALF * Math.sqrt(rnd());
      const y = g1 * BAR_HALF * 0.22;
      const a = x * Math.cos(BAR_ANGLE) - y * Math.sin(BAR_ANGLE);
      const b = x * Math.sin(BAR_ANGLE) + y * Math.cos(BAR_ANGLE);
      put(k, a, b, g2 * 250, CORE_INK, 0.9);
    } else if (pick < 0.62) {
      // An arm: θ along it, the radius growing as the arm trails the rotation.
      const local = pick < 0.27;
      const r0 = local ? LOCAL.r : ARMS[Math.floor(rnd() * ARMS.length)];
      const theta = local ? LOCAL.from + rnd() * (LOCAL.to - LOCAL.from) : (rnd() * 2 - 1) * Math.PI * 1.4;
      const r = r0 * Math.exp(-theta * PITCH);
      if (r < 3000 || r > DISC_EDGE) { k -= 1; continue; }
      const spread = (local ? 220 : 380) * (0.6 + r / 20000);
      const a = r * Math.cos(theta) + g1 * spread;
      const b = r * Math.sin(theta) + g2 * spread;
      put(k, a, b, g3 * DISC_HEIGHT * 0.5, ARM_INK, local ? 0.7 : 1);
    } else {
      // The disc between the arms: exponential in radius.
      const r = -DISC_SCALE * Math.log(Math.max(1e-9, rnd()));
      if (r > DISC_EDGE || r < 1500) { k -= 1; continue; }
      const theta = rnd() * Math.PI * 2;
      put(k, r * Math.cos(theta), r * Math.sin(theta), g1 * DISC_HEIGHT, DISC_INK, 0.55);
    }
  }
  return { pos, col };
}
