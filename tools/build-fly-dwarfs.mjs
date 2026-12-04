#!/usr/bin/env node
/**
 * build-fly-dwarfs.mjs — the ultracool dwarfs of the flight's neighbourhood.
 *
 * The UltracoolSheet (Best, Dupuy, Liu, Sanghi et al.; v2.1.0, Zenodo,
 * doi:10.5281/zenodo.15802304, licence CC BY 4.0): the late-M, L, T and Y
 * dwarfs its authors gathered from the literature, a few thousand, each with
 * a spectral type and most with a distance. A distance there is either the parallax's
 * (Gaia, or the sheet's own compilation) or, where no parallax is measured,
 * estimated from the dwarf's brightness in one band (W2 mostly, else K or J)
 * and the absolute magnitude its type gives; the sheet says which, and so
 * does the flight. Its proper motion and, for about a fifth, its radial
 * velocity draw its path through space. A dwarf with no distance or no
 * spectral type is left out: it could be placed nowhere, or coloured by
 * nothing.
 *
 *   node tools/build-fly-dwarfs.mjs   →   public/data/fly/dwarfs.bin   (cloud.js packs and reads it)
 *                                     →   public/data/fly/dwarfs.json  (names, types as written, distance errors)
 *
 * Then run tools/name-data.mjs, as after any change under public/data.
 */

import { writeFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packDwarfs } from '../public/js/fly/cloud.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'data', 'fly');
const RECORD = 'https://zenodo.org/api/records/15802304';
const MAIN = 'UltracoolSheet - Main.csv';
// Zenodo turns away a request that does not say who asks.
const ASK = { headers: { 'user-agent': 'Muninn/1.0 (NASA Space Apps 2026)', accept: 'application/json' } };

/** A CSV text as rows of fields, quotes and doubled quotes as RFC 4180 has them. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; } else if (c === '\n') {
      row.push(field.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) rows.push([...row, field]);
  return rows;
}

/** The band a distance was estimated in, from the sheet's dist_formula_source; plx for a parallax. */
export function basisOf(source) {
  const m = /^dist_(plx|W2|Ks_2MASS|K_MKO|J_2MASS|J_MKO)_formula/.exec(source ?? '');
  if (!m) return null;
  return m[1] === 'plx' || m[1] === 'W2' ? m[1] : m[1][0];
}

const number = (s) => (s == null || s === '' || s === 'null' ? NaN : Number(s));
const text = (s) => (s && s !== 'null' ? s.trim() : '');

/**
 * One of the sheet's rows, by its column names, as the flight needs it; null
 * for a dwarf with no distance, no position or no type. The type as written
 * is the one its number came from: optical for most M and L dwarfs,
 * infrared for T and Y. Its motion, the sheet's adopted proper motion
 * (µα·cos δ, µδ) and radial velocity, is NaN where the sheet has none.
 */
export function dwarfOf(r) {
  const ra = number(r.ra_j2000_formula);
  const dec = number(r.dec_j2000_formula);
  const pc = number(r.dist_formula);
  const type = Math.abs(number(r.sptnum_formula));
  const basis = basisOf(r.dist_formula_source);
  if (![ra, dec, pc, type].every(Number.isFinite) || !(pc > 0) || !basis) return null;
  const optical = number(r.sptnum_opt_formula) === number(r.sptnum_formula);
  const written = (optical ? text(r.spt_opt) : text(r.spt_ir)) || text(r.spt_opt) || text(r.spt_ir);
  const err = number(r.disterr_formula);
  return {
    name: text(r.name), spt: written, ra, dec, pc, err: Number.isFinite(err) ? err : null, type, basis,
    pmra: number(r.pmra_formula), pmdec: number(r.pmdec_formula), rv: number(r.rv_formula),
  };
}

async function main() {
  const record = await (await fetch(RECORD, { ...ASK, signal: AbortSignal.timeout(60_000) })).json();
  const file = record.files.find((f) => f.key === MAIN);
  if (!file) throw new Error(`${MAIN} is not in the record`);
  const res = await fetch(file.links.self, { ...ASK, signal: AbortSignal.timeout(300_000) });
  if (!res.ok) throw new Error(`Zenodo: HTTP ${res.status}`);
  const [head, ...body] = parseCsv(await res.text());
  const rows = body.filter((cells) => cells.length === head.length)
    .map((cells) => Object.fromEntries(head.map((h, j) => [h, cells[j]])));
  const dwarfs = rows.map(dwarfOf).filter(Boolean);
  await writeFile(join(OUT, 'dwarfs.bin'), packDwarfs(dwarfs));
  await writeFile(join(OUT, 'dwarfs.json'), `${JSON.stringify({
    source: `UltracoolSheet v${record.metadata.version} (Best et al.), doi:${record.doi}, CC BY 4.0`,
    version: record.metadata.version,
    count: dwarfs.length,
    // Name, type as written, distance's error (pc, null where the sheet gives none): in dwarfs.bin's order.
    rows: dwarfs.map((d) => [d.name, d.spt, d.err == null ? null : Number(d.err.toPrecision(3))]),
  })}\n`);
  const measured = dwarfs.filter((d) => d.basis === 'plx').length;
  console.log(`${dwarfs.length} of ${rows.length} dwarfs placed; ${measured} by parallax, ${dwarfs.length - measured} estimated`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
