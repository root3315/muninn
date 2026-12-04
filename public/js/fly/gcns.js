/**
 * gcns.js — the Gaia Catalogue of Nearby Stars (Gaia Collaboration, Smart et
 * al. 2021, A&A 649, A6): every object Gaia places within 100 pc of the Sun,
 * drawn faintly under the dwarfs at the neighbourhood's scale, coloured by
 * its Gaia BP − RP colour (tools/build-fly-gcns.mjs packs it).
 *
 * The packed file: Int16 x, y, z for every star (ICRS, hundredths of a
 * parsec from the Sun: ±327 pc fits), then one Uint8 each for BP − RP, in
 * fortieths of a magnitude from −0.5 (255 where Gaia has no colour).
 */
export const GCNS_SCALE = 0.01;
const NO_COLOUR = 255;

/** A BP − RP colour packed in a byte, and back. */
export const packColour = (bprp) => (Number.isFinite(bprp) ? Math.max(0, Math.min(254, Math.round((bprp + 0.5) * 40))) : NO_COLOUR);
export const unpackColour = (byte) => (byte === NO_COLOUR ? NaN : byte / 40 - 0.5);

/** Stars { pos (pc), bprp } into the packed bytes. */
export function packGcns(stars) {
  const n = stars.length;
  const out = new ArrayBuffer(n * 7);
  const xyz = new Int16Array(out, 0, n * 3);
  const col = new Uint8Array(out, n * 6, n);
  stars.forEach((s, i) => {
    for (let j = 0; j < 3; j++) xyz[i * 3 + j] = Math.round(s.pos[j] / GCNS_SCALE);
    col[i] = packColour(s.bprp);
  });
  return new Uint8Array(out);
}

/**
 * A star's colour from BP − RP, as the eye would take it: blue-white for the
 * hottest, through white and yellow, to orange and deep red for the coolest
 * M dwarfs. Grey-white where Gaia has no colour.
 */
export function colourOfBpRp(bprp) {
  if (!Number.isFinite(bprp)) return [0.8, 0.8, 0.8];
  const stops = [[-0.3, [0.66, 0.76, 1]], [0.8, [1, 0.96, 0.88]], [1.8, [1, 0.74, 0.48]], [3, [1, 0.5, 0.32]], [4.5, [0.85, 0.3, 0.24]]];
  if (bprp <= stops[0][0]) return [...stops[0][1]];
  for (let k = 1; k < stops.length; k++) {
    const [b1, c1] = stops[k];
    const [b0, c0] = stops[k - 1];
    if (bprp <= b1) return c0.map((c, j) => c + (c1[j] - c) * ((bprp - b0) / (b1 - b0)));
  }
  return [...stops.at(-1)[1]];
}

/** The packed file read back as dots: { count, pos (Float32Array, pc), col (Float32Array, four a star) }. */
export function readGcns(buffer, brightness = 1) {
  const count = Math.floor(buffer.byteLength / 7);
  const xyz = new Int16Array(buffer, 0, count * 3);
  const bytes = new Uint8Array(buffer, count * 6, count);
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 4);
  for (let i = 0; i < count * 3; i++) pos[i] = xyz[i] * GCNS_SCALE;
  for (let i = 0; i < count; i++) {
    col.set(colourOfBpRp(unpackColour(bytes[i])), i * 4);
    col[i * 4 + 3] = brightness;
  }
  return { count, pos, col };
}
