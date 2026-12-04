#!/usr/bin/env node
/**
 * build-fly-smallbodies.mjs — the asteroids and comets SPHEREx has seen, for
 * the flight's Solar System.
 *
 * Which bodies: JPL's Small-Body Database (Query API, ssd-api.jpl.nasa.gov,
 * public, a NASA service) for the numbered ones among the brighter of each
 * kind (CANDIDATES below). Where and when SPHEREx saw each: IRSA's Moving
 * Object Search Tool (MOST, catalogue "spherex"), which takes a body's orbit
 * from JPL Horizons and lists every SPHEREx exposure whose field it stood in,
 * with where it was predicted to be, how far from the Sun and the Earth, and
 * how bright. SPHEREx data are public (IRSA, NASA/IPAC). That is a prediction
 * from the orbit, not a detection measured in the frames: it says the body
 * was in the field.
 *
 * Each body is kept with one visit: three or more exposures with gaps under
 * twelve hours, over which it moved between 40″ and 420″ (enough to be seen
 * moving, still inside a 10′ field); of several, the one where it was
 * brightest. It is placed where it was then, the Earth's place that day plus
 * its line of sight times its distance from the Earth, so the bodies are not
 * one snapshot: each carries its own day.
 *
 *   node tools/build-fly-smallbodies.mjs   →   public/data/fly/smallbodies.json
 *
 * MOST's answers are kept in .cache/most/, so a second run asks only for what
 * the first missed. Then run tools/name-data.mjs.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { heliocentric } from '../public/js/ephemeris.js';
import { toEquatorial } from '../public/js/fly/solar.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'data', 'fly', 'smallbodies.json');
const CACHE = join(ROOT, '.cache', 'most');
const UA = { 'user-agent': 'Muninn/1.0 (NASA Space Apps 2026)' };
const SBDB = 'https://ssd-api.jpl.nasa.gov/sbdb_query.api';
const MOST = 'https://irsa.ipac.caltech.edu/cgi-bin/MOST/nph-most';
/** Seven months of the survey: every part of the sky is seen at least once in six. */
const WINDOW = ['2025-05-01', '2025-12-01'];
const ASKING_AT_ONCE = 6;

/**
 * The bodies asked about: numbered, and among the brighter of their kind
 * (absolute magnitude H), so that SPHEREx could see them at all. JPL's
 * classes, and what the flight calls them.
 */
const H_LT = (h) => JSON.stringify({ AND: [`H|LT|${h}`] });
const CANDIDATES = [
  { kind: 'trojan', q: { 'sb-class': 'TJN', 'sb-cdata': H_LT(12.5) } },
  { kind: 'asteroid', q: { 'sb-class': 'MBA,IMB,OMB,MCA,HYA,AST', 'sb-cdata': H_LT(10.5) } },
  { kind: 'nea', q: { 'sb-group': 'neo', 'sb-kind': 'a', 'sb-cdata': H_LT(17) } },
  { kind: 'centaur', q: { 'sb-class': 'CEN', 'sb-cdata': H_LT(12) } },
  { kind: 'tno', q: { 'sb-class': 'TNO', 'sb-cdata': H_LT(5.5) } },
  { kind: 'comet', q: { 'sb-kind': 'c', 'sb-cdata': JSON.stringify({ AND: ['q|LT|4'] }) } },
];

const MAX_GAP_DAYS = 0.5;
const MOVED_ARCSEC = [40, 420];
const MJD_JD = 2400000.5;
const D2R = Math.PI / 180;

/** An IPAC table (MOST's answer) as rows of named fields, by the header's column bounds. */
export function parseIpac(text) {
  const lines = text.split('\n');
  const head = lines.find((l) => l.startsWith('|'));
  if (!head) return [];
  const bars = [...head.matchAll(/\|/g)].map((m) => m.index);
  const names = bars.slice(0, -1).map((b, k) => head.slice(b + 1, bars[k + 1]).trim());
  return lines.filter((l) => l.trim() && !l.startsWith('|') && !l.startsWith(String.fromCharCode(92)))
    .map((l) => Object.fromEntries(names.map((n, k) => [n, l.slice(bars[k] + 1, bars[k + 1] + 1).trim()])));
}

/** Angular separation of two places on the sky, arcseconds. */
export function separationArcsec(a, b) {
  const s = Math.sin(a.dec * D2R) * Math.sin(b.dec * D2R)
    + Math.cos(a.dec * D2R) * Math.cos(b.dec * D2R) * Math.cos((a.ra - b.ra) * D2R);
  return (Math.acos(Math.min(1, Math.max(-1, s))) / D2R) * 3600;
}

/**
 * The visit kept from MOST's rows: exposures (one row per detector, the same
 * time for all six) grouped where they follow each other within twelve
 * hours; of the groups with three or more exposures and a motion in range,
 * the one where the body was brightest. Returns { first, last, n, moved,
 * hours, band } or null.
 */
export function chooseVisit(rows) {
  const byTime = new Map();
  for (const r of rows) {
    const mjd = Number(r.mjd_start);
    if (!Number.isFinite(mjd) || byTime.has(mjd)) continue;
    byTime.set(mjd, {
      mjd, ra: Number(r.ra_obj), dec: Number(r.dec_obj), sun: Number(r.sun_dist), geo: Number(r.geo_dist),
      v: Number(r.vmag), band: r.productid,
    });
  }
  const shots = [...byTime.values()].filter((s) => [s.ra, s.dec, s.geo].every(Number.isFinite)).sort((a, b) => a.mjd - b.mjd);
  const groups = [];
  for (const s of shots) {
    const last = groups.at(-1);
    if (last && s.mjd - last.at(-1).mjd < MAX_GAP_DAYS) last.push(s);
    else groups.push([s]);
  }
  let best = null;
  for (const g of groups) {
    if (g.length < 3) continue;
    const moved = separationArcsec(g[0], g.at(-1));
    if (moved < MOVED_ARCSEC[0] || moved > MOVED_ARCSEC[1]) continue;
    const v = Number.isFinite(g[0].v) ? g[0].v : 99;
    if (!best || v < best.v) best = { first: g[0], last: g.at(-1), n: g.length, moved, hours: (g.at(-1).mjd - g[0].mjd) * 24, band: g[0].band, v };
  }
  return best;
}

/**
 * Where a body was round the Sun, au on ICRS axes: the Earth's place at
 * `mjd` (JPL's Earth–Moon barycentre, within 5,000 km of the Earth, and
 * SPHEREx a few hundred km above it) plus its line of sight times its
 * distance from the Earth.
 */
export function heliocentricAt(mjd, ra, dec, geoAu) {
  const T = (mjd + MJD_JD - 2451545.0) / 36525;
  const earth = toEquatorial(heliocentric('earth', T));
  const cd = Math.cos(dec * D2R);
  const dir = [cd * Math.cos(ra * D2R), cd * Math.sin(ra * D2R), Math.sin(dec * D2R)];
  return earth.map((c, j) => c + dir[j] * geoAu);
}

async function candidates() {
  const out = new Map();
  for (const { kind, q } of CANDIDATES) {
    const url = `${SBDB}?${new URLSearchParams({ fields: 'spkid,full_name,class,H', 'sb-ns': 'n', ...q })}`;
    const body = await (await fetch(url, { headers: UA, signal: AbortSignal.timeout(120_000) })).json();
    for (const [spkid, name, cls, H] of body.data ?? []) {
      if (!out.has(spkid)) out.set(spkid, { spkid, name: name.trim(), cls, H: Number(H), kind });
    }
    console.log(`${kind}: ${body.count}`);
  }
  return [...out.values()];
}

/**
 * MOST's answer for one body, from the cache or asked. Only an answer MOST
 * finished is kept: one that names the body (its header's object_name),
 * with or without exposures. An empty one, or Horizons not answering MOST,
 * is asked again, up to three times, a little later each time.
 */
async function most(spkid, tries = 3) {
  const file = join(CACHE, `${spkid}.txt`);
  try { return await readFile(file, 'utf8'); } catch { /* not asked yet */ }
  const p = new URLSearchParams({
    catalog: 'spherex', input_type: 'name_input', obj_name: `${spkid}:NID`, output_mode: 'Brief',
    obs_begin: WINDOW[0], obs_end: WINDOW[1],
  });
  for (let k = 1; ; k++) {
    const res = await fetch(`${MOST}?${p}`, { headers: UA, signal: AbortSignal.timeout(300_000) });
    const text = await res.text();
    if (res.ok && text.includes('object_name')) {
      await writeFile(file, text);
      return text;
    }
    if (k >= tries) throw new Error(`MOST ${spkid}: ${res.ok ? text.trim().slice(0, 80) || 'empty' : `HTTP ${res.status}`}`);
    await new Promise((done) => { setTimeout(done, 5000 * k); });
  }
}

/** One body as the flight keeps it, or null if SPHEREx has no visit of it that qualifies. */
function bodyOf(c, text) {
  const visit = chooseVisit(parseIpac(text));
  if (!visit) return null;
  const { first } = visit;
  const mid = (first.mjd + visit.last.mjd) / 2;
  const at = heliocentricAt(first.mjd, first.ra, first.dec, first.geo);
  return [
    c.name, c.kind, ...at.map((x) => Number(x.toFixed(5))),
    Number(first.ra.toFixed(5)), Number(first.dec.toFixed(5)), Number(mid.toFixed(4)),
    Number(first.sun.toFixed(3)), Number.isFinite(visit.v) && visit.v < 99 ? visit.v : null,
    Math.round(visit.moved), Number(visit.hours.toFixed(1)), visit.n, visit.band,
  ];
}

async function main() {
  await mkdir(CACHE, { recursive: true });
  const list = await candidates();
  const kept = [];
  let next = 0;
  let failed = 0;
  const worker = async () => {
    while (next < list.length) {
      const c = list[next++];
      try {
        const b = bodyOf(c, await most(c.spkid));
        if (b) kept.push({ b, v: b[10] ?? 99 });
      } catch (err) {
        failed++;
        console.warn(String(err.message ?? err));
      }
      if (next % 100 === 0) console.log(`${next} of ${list.length} asked, ${kept.length} kept`);
    }
  };
  await Promise.all(Array.from({ length: ASKING_AT_ONCE }, worker));
  kept.sort((a, b) => a.v - b.v);
  await writeFile(OUT, `${JSON.stringify({
    source: 'IRSA Moving Object Search Tool (SPHEREx); JPL Small-Body Database',
    asked: list.length,
    window: WINDOW,
    // Name, kind, x, y, z (au, ICRS, from the Sun), RA, Dec (deg) at the visit's first exposure,
    // visit's middle (MJD), distance from the Sun (au), V, arcsec moved, hours spanned, exposures, band.
    columns: ['name', 'kind', 'x', 'y', 'z', 'ra', 'dec', 'mjd', 'sun', 'v', 'moved', 'hours', 'n', 'band'],
    rows: kept.map((k) => k.b),
  })}\n`);
  console.log(`${kept.length} of ${list.length} bodies kept; ${failed} not answered`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
