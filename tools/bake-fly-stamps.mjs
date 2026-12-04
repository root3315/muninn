#!/usr/bin/env node
/**
 * bake-fly-stamps.mjs — SPHEREx stamps, baked, for the places the flight's
 * stage opens most: every challenge target without a kept field frame, the
 * 50 nearest ultracool dwarfs, and the 100 brightest small bodies on the day
 * SPHEREx saw them. Each a 2′ window round the place, read the way the page
 * reads one (byte ranges from the public S3 mirror, reprojected north up,
 * the pipeline's flags masked) and cut as survey cutouts are, a small grey
 * PNG; so these open at once instead of after a live read.
 *
 * The frame lists come from the site's own relay, so the server must be up:
 *
 *   PORT=5176 node server.js &
 *   node tools/bake-fly-stamps.mjs [http://127.0.0.1:5176/]
 *     →   public/img/stage/*.png, public/data/fly/stamps.json
 *
 * Then run tools/name-data.mjs.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.argv[2] ?? 'http://127.0.0.1:5176/';
// The page's modules ask the relay at relative addresses: here they go to the server.
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init) => realFetch(typeof url === 'string' && !/^[a-z]+:/i.test(url) ? new URL(url, BASE) : url, init);

const { searchFrames, groupVisits, toS3 } = await import('../public/js/catalog.js');
const { loadStamp } = await import('../public/js/stamp.js');
const { TangentGrid } = await import('../public/js/wcs.js');
const { readDwarfs } = await import('../public/js/fly/cloud.js');
const { visitCandidates } = await import('../public/js/fly/stagecalc.js');
const { toCutoutPNG } = await import('./thumb.mjs');

/** The window and its pixels, as the stage's first read. */
const WINDOW_DEG = 2 / 60;
const PX = 140;
const NEAREST_DWARFS = 50;
const BRIGHTEST_BODIES = 100;
const AT_ONCE = 3;
/** The targets whose field frame is kept already (data/thumbs.json): not baked again. */
const KEPT = new Set(['wise0855', 'hip87937', 'hip108870']);
const TARGETS = ['wise0855', 'hip70890', 'hip87937', 'hip108870'];

const raDec = ([x, y, z]) => {
  const d = Math.hypot(x, y, z);
  return { ra: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360, dec: (Math.asin(z / d) * 180) / Math.PI };
};
/** A file name for a place's stamp, from its name. */
export const stampFile = (name) => `${createHash('sha256').update(name).digest('hex').slice(0, 12)}.png`;

async function places() {
  const fly = join(ROOT, 'public', 'data', 'fly');
  const named = JSON.parse(await readFile(join(fly, 'named.json'), 'utf8')).named;
  const out = TARGETS.filter((k) => !KEPT.has(k)).map((k) => named.find((s) => s.key === k)).filter(Boolean)
    .map((s) => ({ name: s.en, ...raDec(s.pos), band: 'D2' }));
  const bin = await readFile(join(fly, 'dwarfs.bin'));
  const d = readDwarfs(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
  const info = JSON.parse(await readFile(join(fly, 'dwarfs.json'), 'utf8'));
  const order = [...Array(d.count).keys()].sort((a, b) => d.pc[a] - d.pc[b]).slice(0, NEAREST_DWARFS);
  for (const k of order) out.push({ name: info.rows[k][0], ...raDec([d.pos[k * 3], d.pos[k * 3 + 1], d.pos[k * 3 + 2]]), band: d.type[k] >= 20 ? 'D6' : 'D2' });
  const sb = JSON.parse(await readFile(join(fly, 'smallbodies.json'), 'utf8'));
  const col = Object.fromEntries(sb.columns.map((c, j) => [c, j]));
  for (const r of sb.rows.slice(0, BRIGHTEST_BODIES)) out.push({ name: r[col.name], ra: r[col.ra], dec: r[col.dec], band: 'all', mjd: r[col.mjd] });
  return out;
}

/** One place's stamp: its first visit (or its own day's) that covers the window. */
async function bake(p, dir) {
  const { frames } = await searchFrames({ ra: p.ra, dec: p.dec });
  const visits = groupVisits(frames, { ra: p.ra, dec: p.dec, band: p.band });
  const grid = new TangentGrid(p.ra, p.dec, WINDOW_DEG, PX, PX);
  for (const visit of visitCandidates(visits, p.mjd ?? null, { count: 4 })) {
    const stamp = await loadStamp(toS3(visit.url), grid, { minCoverage: 0.9 }).catch(() => null);
    if (!stamp) continue;
    const png = toCutoutPNG(stamp, PX);
    const file = stampFile(p.name);
    await writeFile(join(dir, file), png);
    return { file, band: visit.band, iso: visit.iso.slice(0, 19), visits: visits.length, fovArcmin: 2, bytes: png.length };
  }
  return null;
}

async function main() {
  const dir = join(ROOT, 'public', 'img', 'stage');
  await mkdir(dir, { recursive: true });
  const list = await places();
  const index = {};
  let next = 0;
  let bytes = 0;
  const worker = async () => {
    while (next < list.length) {
      const p = list[next++];
      try {
        const got = await bake(p, dir);
        if (!got) { console.warn(`${p.name}: no visit covers it`); continue; }
        bytes += got.bytes;
        delete got.bytes;
        index[p.name] = got;
        console.log(`${p.name}: ${got.band} ${got.iso.slice(0, 10)}`);
      } catch (err) {
        console.warn(`${p.name}: ${err.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  await writeFile(join(ROOT, 'public', 'data', 'fly', 'stamps.json'), `${JSON.stringify({ fovArcmin: 2, stamps: index })}\n`);
  console.log(`${Object.keys(index).length} of ${list.length} baked, ${(bytes / 1024).toFixed(0)} KB`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
