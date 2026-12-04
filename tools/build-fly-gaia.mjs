#!/usr/bin/env node
/**
 * build-fly-gaia.mjs — Gaia DR3's brighter stars beyond the GCNS, for the
 * flight's neighbourhood: the cloud of real stars round the 1,000 ly ring
 * and out to a few kiloparsecs.
 *
 * From ESA's Gaia archive (TAP, gaiadr3.gaia_source; ESA/Gaia/DPAC, licence
 * CC BY-SA 3.0 IGO): every star brighter than G = 10 whose parallax is
 * measured to better than a tenth (parallax_over_error > 10), from 0.3 mas
 * (3.3 kpc) up to 10 mas (100 pc), where the GCNS (build-fly-gcns.mjs)
 * takes over. Placed at 1 / parallax, coloured by BP − RP, and packed as
 * gcns.js packs, in tenths of a parsec (±3.3 kpc fits an int16; a tenth of
 * a parsec is finer than any of these parallaxes can place a star).
 *
 * Asked in 72 slices of right ascension, each read as it streams in, so the
 * whole table is never held as text; the archive answers at most 50,000
 * rows at once, and a slice that comes back with that many is split.
 *
 *   node tools/build-fly-gaia.mjs   →   public/data/fly/gaia.bin
 *
 * Then run tools/name-data.mjs.
 */

import { writeFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packGcns } from '../public/js/fly/gcns.js';
import { direction } from '../public/js/gate.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'data', 'fly', 'gaia.bin');
const TAP = 'https://gea.esac.esa.int/tap-server/tap/sync';
export const GAIA_G_LIMIT = 10;
export const GAIA_SCALE = 0.1;
const SLICES = 72;
/** The archive stops a synchronous answer at this many rows: a slice that reaches it is cut, and is asked again in halves. */
const ROW_CAP = 50000;

/** The ADQL for one slice of right ascension, [lo, hi) degrees. */
export function sliceQuery(lo, hi) {
  return 'SELECT ra, dec, parallax, bp_rp FROM gaiadr3.gaia_source'
    + ` WHERE phot_g_mean_mag < ${GAIA_G_LIMIT} AND parallax_over_error > 10`
    + ` AND parallax >= 0.3 AND parallax < 10 AND ra >= ${lo} AND ra < ${hi}`;
}

/** One CSV row (ra, dec, parallax in mas, bp_rp) as { pos (pc), bprp }, or null. */
export function gaiaStarOf(line) {
  const [ra, dec, plx, bprp] = line.split(',').map((c) => (c === '' ? NaN : Number(c)));
  if (![ra, dec, plx].every(Number.isFinite) || !(plx > 0)) return null;
  return { pos: direction(ra, dec).map((c) => (c * 1000) / plx), bprp };
}

/** The archive's answer to one query, asked again up to three times, a little later each time, when it fails. */
async function ask(body, what) {
  for (let k = 1; ; k++) {
    const res = await fetch(TAP, { method: 'POST', body, signal: AbortSignal.timeout(1_800_000) }).catch((err) => ({ ok: false, status: err.message }));
    if (res.ok) return res;
    if (k >= 3) throw new Error(`Gaia TAP, RA ${what}: ${res.status}`);
    await new Promise((done) => { setTimeout(done, 10000 * k); });
  }
}

/** Read one slice as it streams into `into`; a slice the archive cut short is read again in halves. */
async function readSlice(lo, hi, into) {
  const mark = into.length;
  const body = new URLSearchParams({ REQUEST: 'doQuery', LANG: 'ADQL', FORMAT: 'csv', QUERY: sliceQuery(lo, hi) });
  const res = await ask(body, `${lo}–${hi}°`);
  const decoder = new TextDecoder();
  let rest = '';
  let header = true;
  let n = 0;
  for await (const chunk of res.body) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n');
    rest = lines.pop();
    for (const line of lines) {
      if (header) { header = false; continue; }
      const star = gaiaStarOf(line.trim());
      if (star) { into.push(star); n++; }
    }
  }
  const last = gaiaStarOf(rest.trim());
  if (last) { into.push(last); n++; }
  if (n < ROW_CAP) return n;
  into.length = mark;
  const mid = (lo + hi) / 2;
  return await readSlice(lo, mid, into) + await readSlice(mid, hi, into);
}

async function main() {
  const stars = [];
  for (let k = 0; k < SLICES; k++) {
    const n = await readSlice((360 / SLICES) * k, (360 / SLICES) * (k + 1), stars);
    console.log(`slice ${k + 1} of ${SLICES}: ${n} stars, ${stars.length} in all`);
  }
  const bytes = packGcns(stars, GAIA_SCALE);
  await writeFile(OUT, bytes);
  console.log(`${stars.length} stars, ${(bytes.byteLength / 2 ** 20).toFixed(2)} MB`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
