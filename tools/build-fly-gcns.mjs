#!/usr/bin/env node
/**
 * build-fly-gcns.mjs — the Gaia Catalogue of Nearby Stars for the flight.
 *
 * Gaia Collaboration, Smart et al. 2021, A&A 649, A6 (VizieR J/A+A/649/A6,
 * table1c): the 331,312 objects Gaia EDR3 places within 100 pc of the Sun,
 * selected by the catalogue's own probability of good astrometry. Each is
 * placed at its RA and Dec (epoch 2016.0) and its median distance (Dist50,
 * from the parallax with the catalogue's prior; VizieR gives it in kpc),
 * coloured by BP − RP.
 * Gaia data: ESA/Gaia/DPAC, licence CC BY-SA 3.0 IGO.
 *
 *   node tools/build-fly-gcns.mjs   →   public/data/fly/gcns.bin   (gcns.js packs and reads it)
 *
 * Asks the VizieR mirror at the CfA, as build-fly-stars.mjs does; then run
 * tools/name-data.mjs.
 */

import { writeFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packGcns } from '../public/js/fly/gcns.js';
import { direction } from '../public/js/gate.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'data', 'fly', 'gcns.bin');
const ASU = 'https://vizier.cfa.harvard.edu/viz-bin/asu-tsv?-source=J/A%2BA/649/A6/table1c'
  + '&-out=RA_ICRS&-out=DE_ICRS&-out=Dist50&-out=BPmag&-out=RPmag&-out.max=400000';

/** One VizieR row (RA, Dec, Dist50 in kpc as VizieR gives it, BP, RP) as { pos (pc), bprp }, or null with no distance. */
export function gcnsStarOf(cells) {
  const [ra, dec, kpc, bp, rp] = cells.map((c) => (c.trim() === '' ? NaN : Number(c)));
  if (![ra, dec, kpc].every(Number.isFinite) || !(kpc > 0)) return null;
  return { pos: direction(ra, dec).map((c) => c * kpc * 1000), bprp: bp - rp };
}

async function main() {
  const res = await fetch(ASU, { signal: AbortSignal.timeout(1_800_000) });
  if (!res.ok) throw new Error(`VizieR: HTTP ${res.status}`);
  const rows = (await res.text()).split('\n').filter((l) => !l.startsWith('#'))
    .map((l) => l.split('\t')).filter((c) => c.length >= 5 && /^\d/.test(c[0].trim()));
  const stars = rows.map(gcnsStarOf).filter(Boolean);
  const bytes = packGcns(stars);
  await writeFile(OUT, bytes);
  console.log(`${stars.length} of ${rows.length} stars placed, ${(bytes.byteLength / 2 ** 20).toFixed(2)} MB`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
