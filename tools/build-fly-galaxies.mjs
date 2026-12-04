#!/usr/bin/env node
/**
 * build-fly-galaxies.mjs — the galaxies round the Milky Way for the flight.
 *
 * The 2MASS Redshift Survey (Huchra et al. 2012, ApJS 199, 26; VizieR
 * J/ApJS/199/26, table3, doi:10.26093/cds/vizier.21990026): the galaxies
 * brighter than K = 11.75 over the whole sky but the Galaxy's own plane,
 * each with a redshift. Placed by galaxies.js: their direction, and the
 * comoving distance of their redshift in a flat ΛCDM universe. A galaxy with
 * no redshift, or one coming towards us (a few of the nearest, whose own
 * motion beats the expansion), has no distance to place it at and is left out.
 *
 *   node tools/build-fly-galaxies.mjs   →   public/data/fly/galaxies.bin   (x, y, z pc, K)
 *                                       →   public/data/fly/galaxies.json  (2MASS IDs, in the same order)
 *
 * Asks the VizieR mirror at the CfA, as build-fly-stars.mjs does; then run
 * tools/name-data.mjs.
 */

import { writeFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { comovingPc } from '../public/js/fly/galaxies.js';
import { direction } from '../public/js/gate.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'data', 'fly');
const ASU = 'https://vizier.cfa.harvard.edu/viz-bin/asu-tsv?-source=J/ApJS/199/26/table3'
  + '&-out=ID&-out=RAJ2000&-out=DEJ2000&-out=Ktmag&-out=cz&-out.max=100000';
const C_KM_S = 299792.458;

/** One VizieR row (ID, RA, Dec, Kt, cz) as { id, pos, k }, or null with no distance to place it at. */
export function galaxyOf(cells) {
  const [id, ra, dec, k, cz] = cells.map((c) => c.trim());
  const v = Number(cz);
  if (!id || !(v > 0) || cz === '') return null;
  const d = comovingPc(v / C_KM_S);
  return { id, pos: direction(Number(ra), Number(dec)).map((c) => c * d), k: k === '' ? NaN : Number(k) };
}

async function main() {
  const res = await fetch(ASU, { signal: AbortSignal.timeout(600_000) });
  if (!res.ok) throw new Error(`VizieR: HTTP ${res.status}`);
  // The rows are the lines of five tab-separated cells with a number for RA; the rest is header.
  const rows = (await res.text()).split('\n').filter((l) => !l.startsWith('#'))
    .map((l) => l.split('\t')).filter((c) => c.length >= 5 && /^\d/.test(c[1].trim()));
  const galaxies = rows.map(galaxyOf).filter(Boolean);
  const out = new Float32Array(galaxies.length * 4);
  galaxies.forEach((g, i) => out.set([...g.pos, g.k], i * 4));
  await writeFile(join(OUT, 'galaxies.bin'), Buffer.from(out.buffer));
  await writeFile(join(OUT, 'galaxies.json'), `${JSON.stringify({
    source: '2MASS Redshift Survey, Huchra et al. 2012, ApJS 199, 26 (VizieR J/ApJS/199/26)',
    count: galaxies.length,
    ids: galaxies.map((g) => g.id),
  })}\n`);
  console.log(`${galaxies.length} of ${rows.length} galaxies placed`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
