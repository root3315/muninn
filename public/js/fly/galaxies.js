/**
 * galaxies.js — the galaxies round the Milky Way, from the 2MASS Redshift
 * Survey (Huchra et al. 2012), for the flight's farthest scale.
 *
 * Each galaxy is placed in its direction at the distance its redshift gives
 * in a flat ΛCDM universe (H0 = 67.7 km/s/Mpc, Ωm = 0.31): the comoving
 * distance, where it is now. For the nearest few hundred, whose own motions
 * are as large as the Universe's expansion at their distance, that distance
 * is rough; a galaxy with no redshift, or one moving towards us, is left out
 * by tools/build-fly-galaxies.mjs.
 *
 * The packed file: four Float32 a galaxy, little-endian: x, y, z (parsecs
 * from the Sun, ICRS axes) and its K magnitude (NaN for none).
 */
export const GALAXY_FLOATS = 4;
const C_KM_S = 299792.458;
const H0 = 67.7;
const OMEGA_M = 0.31;

/** The comoving distance at redshift z, parsecs: c/H0 times ∫ dz / E(z), by Simpson's rule. */
export function comovingPc(z, steps = 64) {
  if (!(z > 0)) return 0;
  const E = (x) => Math.sqrt(OMEGA_M * (1 + x) ** 3 + (1 - OMEGA_M));
  const h = z / steps;
  let sum = 1 / E(0) + 1 / E(z);
  for (let k = 1; k < steps; k++) sum += (k % 2 ? 4 : 2) / E(k * h);
  return ((C_KM_S / H0) * 1e6 * sum * h) / 3;
}

/** The packed file read back: { count, pos (Float32Array, 3 a galaxy), k (Float32Array) }. */
export function readGalaxies(buffer) {
  const f = new Float32Array(buffer);
  const count = Math.floor(f.length / GALAXY_FLOATS);
  const pos = new Float32Array(count * 3);
  const k = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos.set(f.subarray(i * 4, i * 4 + 3), i * 3);
    k[i] = f[i * 4 + 3];
  }
  return { count, pos, k };
}

/**
 * How a galaxy is drawn, from its K magnitude: { size (px), alpha }, larger
 * and brighter for brighter ones, between 2 and 5.5 pixels; with no K, the
 * faintest.
 */
export function galaxyLook(kMag) {
  const x = Number.isFinite(kMag) ? Math.max(0, Math.min(1, (11.75 - kMag) / 6)) : 0;
  return { size: 2 + 3.5 * x, alpha: 0.35 + 0.65 * x };
}
