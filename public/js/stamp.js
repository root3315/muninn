/**
 * stamp.js — pull one epoch's worth of sky out of a 70 MB file and put it on a
 * grid that every other epoch shares.
 *
 * The trick that makes this viable in a browser: SPHEREx Level-2 files live in the
 * public `nasa-irsa-spherex` S3 bucket, which answers HTTP Range requests with
 * `Access-Control-Allow-Origin: *`. So we read the header (64 KB), work out which
 * detector rows the target actually falls on, and fetch only those (~1 MB). The
 * other 69 MB — the PSF cube, the variance plane, the zodiacal model — stays on
 * the server.
 *
 * Each epoch arrives at a different roll angle, so the raw pixels never line up.
 * We resample onto a shared north-up tangent grid; only then does blinking mean
 * anything.
 */

import { scanHDUs, decodePixels, readHeader, dataLength, padded } from './fits.js';
import { WCS } from './wcs.js';
import { skySigma } from './depth.js';
import { deadline, withRetry, FRAME_DEADLINE_MS } from './net.js';
import { onHost, rangeProblem, fetchFrame } from './ranges.js';
import { parseWaveTable, wavelengthAt } from './spectrum.js';
import { riceDecode } from './rice.js';

/**
 * The first read of a file. SPHEREx's IMAGE data start at 25,920 or 28,800
 * bytes, so 36 KB holds both headers with room; a file that needs more is
 * read again at twice the size.
 */
const HEADER_PROBE = 36864;
const MAX_HEADER = 1 << 20;

/**
 * Asks per range: a dropped connection, a gateway error or a short answer is
 * asked again after a growing wait, every second time at the bucket's other
 * name; the first ask goes through the site's own relay where there is one
 * (see ranges.js). What was read before stays read.
 */
const RANGE_TRIES = 4;

const fault = (message, extra) => Object.assign(new Error(message), extra);

function fetchRange(url, start, end, signal, { cache = 'default' } = {}) {
  return withRetry((attempt) => fetchRangeOnce(onHost(url, attempt), start, end, signal, cache, attempt), { signal, tries: RANGE_TRIES });
}

async function fetchRangeOnce(url, start, end, signal, cache, attempt) {
  const res = await fetchFrame(url, {
    headers: { Range: `bytes=${start}-${end}` },
    signal: deadline(signal, FRAME_DEADLINE_MS),
    cache,
  }, attempt);
  if (!res.ok) throw fault(`${res.status} ${res.statusText} on ${url}`, { status: res.status });
  if (res.status === 206) return checked(res, await res.arrayBuffer(), start, end, url);
  // A server that ignores Range answers 200 with the whole file. From byte 0
  // those are still the right bytes, only more of them; from anywhere else
  // they would be decoded as the wrong detector rows, without an error.
  if (start === 0) {
    const whole = await res.arrayBuffer();
    if (whole.byteLength < end + 1) throw fault(`cut short: ${whole.byteLength} bytes on ${url}`, { retry: true });
    return whole.slice(0, end + 1);
  }
  throw fault(`Range not honoured (HTTP ${res.status}) on ${url}`, { retry: false });
}

/** The bytes, or a failure worth asking again for when they are not the bytes asked for. */
function checked(res, body, start, end, url) {
  const problem = rangeProblem({
    start, end, length: body.byteLength,
    contentLength: res.headers.get('content-length'), contentRange: res.headers.get('content-range'),
  });
  if (problem) throw fault(`${problem} on ${url}`, { retry: true });
  return body;
}

/**
 * A file read more than once in a session — its wavelength, then its pixels;
 * or the same field's spectrum for a second mark — has its header and its
 * wavelength table kept, so the second read costs nothing. A failed or
 * cancelled read is forgotten, so it can be asked again.
 */
const KEPT_FILES = 256;

function remembered(cache, key, read) {
  if (cache.has(key)) return cache.get(key);
  const promise = read();
  cache.set(key, promise);
  promise.catch(() => { if (cache.get(key) === promise) cache.delete(key); });
  while (cache.size > KEPT_FILES) cache.delete(cache.keys().next().value);
  return promise;
}

const headers = new Map();
const waveTables = new Map();

/** The IMAGE extension's header, read once per file. */
const readImageHDU = (url, signal) => remembered(headers, url, () => scanImageHDU(url, signal));

function fitsOrFault(buf) {
  const head = new TextDecoder('latin1').decode(new Uint8Array(buf, 0, Math.min(6, buf.byteLength)));
  if (head !== 'SIMPLE') throw fault('not a FITS file', { retry: true });
  return buf;
}

/** Read enough of the file to describe HDU 0 and the IMAGE extension. */
async function scanImageHDU(url, signal) {
  let want = HEADER_PROBE;
  for (;;) {
    const size = want;
    // Bytes of the right length that are not a FITS file (a proxy's error
    // page with a 206 on it) are a bad answer, asked for once more.
    const buf = await withRetry(() => fetchRange(url, 0, size - 1, signal).then(fitsOrFault), { signal, tries: 2 });
    let hdus;
    try {
      hdus = scanHDUs(buf, { limit: 3 });
    } catch (err) {
      throw fault(`unreadable header (${err.message}) on ${url}`, { retry: false });
    }
    const img = hdus.find((h) => h.name === 'IMAGE' && h.cards.get('NAXIS') === 2);
    if (img) return img;
    if (want >= MAX_HEADER) throw new Error('No IMAGE extension in the first megabyte');
    want *= 2;
  }
}

/**
 * The pipeline's own verdict on a pixel, from the FLAGS extension that follows
 * the image. These bits mean the pixel did not see the sky in this exposure:
 * a cosmic-ray jump caught up the ramp (TRANSIENT), an onboard processing
 * error, a dead, hot or cold pixel, lost data, or charge persisting from an
 * earlier bright source. Bit numbers are the MP_* keys of the FLAGS header
 * in Quick Release files and the MSKN* keys from DR1 on; they did not change.
 *
 * Deliberately not masked: OVERFLOW (the cores of bright stars), OUTLIER (set
 * on real sources too) and SOURCE (a known source, i.e. the sky itself); nor
 * GHOST, an optical reflection of a very bright source that can spread over
 * tens of pixels of real sky. It is kept in the picture and carried in the
 * quality plane instead, so a mark on it is not measured (see QUALITY).
 *
 * Without this the "flash" that opened the Atala field on 6 Jul 2025 was one
 * pixel at eleven times its neighbours: FLAGS 0x80005 in QR2 (TRANSIENT,
 * SUR_ERROR, OUTLIER) and 0x45 in DR1 (TRANSIENT, SUR_ERROR, NONFUNC). Every
 * one of Hunter X's standouts there was a flagged pixel as well.
 */
const MASK_BITS = {
  TRANSIENT: 0, SUR_ERROR: 2, NONFUNC: 6, MISSING_DATA: 9, HOT: 10, COLD: 11, PERSIST: 17,
  // DR1 adds artefact planes. A satellite streak and a "snowball" (a burst
  // of charge from a particle shower) are each a one-visit bright patch:
  // exactly what a mover hunt would otherwise report.
  STREAK: 25, SNOWBALL: 27,
  // A star's copy elsewhere on the detector, and the ring the pipeline draws
  // round a cosmic-ray hit or a snowball. Both are tied to the detector, so
  // on the sky they land somewhere new each visit: a one-visit spot, the
  // size of a star. Bit numbers per the DR1 FLAGS header (MSKN0020, MSKN0028).
  CROSSTALK: 20, HALO: 28,
};
const FLAG_MASK = Object.values(MASK_BITS).reduce((m, bit) => m | (1 << bit), 0);

/**
 * OVERFLOW is left in the picture but not forgotten: a pixel whose ramp ran
 * past the detector's well holds no brightness and no position worth
 * quoting. The measurement is told through a per-sample quality plane, cut
 * on the same grid as the pixels and taken from the nearest detector pixel
 * (a flag is a statement about one pixel; averaging it means nothing).
 */
const OVERFLOW_BIT = 1;
/** An optical ghost of a bright source (MSKN0022): real-looking light that is not sky. */
const GHOST_BIT = 22;
export const QUALITY = { OVERFLOW: 1, HOLE: 2, GHOST: 4 };
const FLAGS_HEADER_PROBE = 5 * 2880 * 4;
/**
 * A compressed FLAGS plane's row pointers, 8 bytes for each of the
 * detector's 2040 rows, read with its header: the header ends where they
 * begin, so one read in place of two, and a round trip off every frame.
 */
const FLAGS_POINTER_BYTES = 2048 * 8;

/**
 * Where the FLAGS header of a Level-2 file starts when its image is the
 * usual 2040 × 2040 plane of 32-bit floats: straight after the image's
 * data, which begins at one of the two offsets HEADER_PROBE is sized for.
 * One read that covers both cases is asked for beside the file's first
 * read, so the flags' header and row pointers are in hand together with the
 * image header, a round trip sooner than reading them after it. A file laid
 * out any other way finds its FLAGS header outside this window and reads it
 * as before.
 */
const USUAL_IMAGE_BYTES = padded(2040 * 2040 * 4);
const FLAGS_AHEAD_FROM = 25920 + USUAL_IMAGE_BYTES;
const FLAGS_AHEAD_TO = 28800 + USUAL_IMAGE_BYTES + FLAGS_HEADER_PROBE + FLAGS_POINTER_BYTES;
/**
 * The read ahead stays out of the browser's cache. Two reads of one file at
 * the same moment queue on its cache entry: the image header waited for the
 * read ahead, and on a second visit the entry was rewritten and every range
 * of the file was fetched again (30 MB instead of under 1 MB for ten visits).
 */
const AHEAD_CACHE = { cache: 'no-store' };

/**
 * Read the FLAGS plane for the same detector rows as the image.
 * Returns the raw rows and the bytes they cost, or null when the file has no
 * FLAGS extension right after the image (then nothing is masked and nothing
 * is claimed). It touches no pixels, so it runs beside the image read rather
 * than after it: two of a frame's four round trips at the same time.
 */
async function readFlags(url, img, rowFrom, rowTo, nx, signal, ahead = null) {
  const at = img.dataStart + padded(img.dataBytes ?? dataLength(img.cards));
  const want = FLAGS_HEADER_PROBE + FLAGS_POINTER_BYTES;
  // The bytes read ahead count as read whether or not they were used.
  let spent = 0;
  let head = null;
  // A read ahead that failed is only a round trip not saved.
  const early = ahead && await ahead.catch((err) => {
    if (err?.name === 'AbortError') throw err;
    return null;
  });
  if (early) {
    spent = early.byteLength;
    const from = at - FLAGS_AHEAD_FROM;
    if (from >= 0 && from + want <= early.byteLength) head = early.slice(from, from + want);
  }
  if (!head) {
    head = await fetchRange(url, at, at + want - 1, signal);
    spent += head.byteLength;
  }
  let hdr = readHeader(head, 0);
  if (!hdr) {
    head = await fetchRange(url, at, at + 4 * FLAGS_HEADER_PROBE - 1, signal);
    spent += head.byteLength;
    hdr = readHeader(head, 0);
  }
  if (!hdr || String(hdr.cards.get('EXTNAME') ?? '').trim() !== 'FLAGS') return null;
  const dataAt = at + hdr.headerBytes;
  if (hdr.cards.get('ZIMAGE') === true) {
    const tiles = await readRiceRows(url, hdr.cards, dataAt, rowFrom, rowTo, nx, signal, { buf: head, at });
    return tiles && { values: tiles.values, bytes: spent + tiles.bytes };
  }
  if (hdr.cards.get('BITPIX') !== 32 || hdr.cards.get('NAXIS1') !== nx) return null;

  const raw = await fetchRange(url, dataAt + (rowFrom - 1) * nx * 4, dataAt + rowTo * nx * 4 - 1, signal);
  const view = new DataView(raw);
  const values = new Int32Array(raw.byteLength / 4);
  for (let k = 0; k < values.length; k++) values[k] = view.getInt32(k * 4, false);
  return { values, bytes: spent + raw.byteLength };
}

/**
 * The same rows when FLAGS is a tile-compressed image (DR1 onward): one
 * RICE_1 tile per detector row. Two reads: the rows' heap pointers, then the
 * stretch of heap they point into. Any other layout returns null, so the
 * frame is shown unmasked and says so, rather than masked wrongly.
 */
async function readRiceRows(url, cards, dataAt, rowFrom, rowTo, nx, signal, have = null) {
  if (String(cards.get('ZCMPTYPE') ?? '').trim() !== 'RICE_1') return null;
  if (cards.get('ZBITPIX') !== 32 || cards.get('ZNAXIS1') !== nx) return null;
  if (cards.get('ZTILE1') !== nx || (cards.get('ZTILE2') ?? 1) !== 1) return null;
  if (cards.get('NAXIS1') !== 8 || !/^1?P/.test(String(cards.get('TFORM1') ?? ''))) return null;
  let block = 32;
  for (let k = 1; cards.has(`ZNAME${k}`); k++) {
    const name = String(cards.get(`ZNAME${k}`)).trim();
    if (name === 'BLOCKSIZE') block = cards.get(`ZVAL${k}`);
    if (name === 'BYTEPIX' && cards.get(`ZVAL${k}`) !== 4) return null;
  }

  // The pointers come with the header's read when it reached them.
  const ptrFrom = dataAt + (rowFrom - 1) * 8;
  const ptrTo = dataAt + rowTo * 8;
  const inHead = have && ptrTo - have.at <= have.buf.byteLength;
  const pointers = inHead
    ? new DataView(have.buf, ptrFrom - have.at, ptrTo - ptrFrom)
    : new DataView(await fetchRange(url, ptrFrom, ptrTo - 1, signal));
  const rows = rowTo - rowFrom + 1;
  const tiles = [];
  for (let r = 0; r < rows; r++) tiles.push([pointers.getInt32(r * 8, false), pointers.getInt32(r * 8 + 4, false)]);
  const from = Math.min(...tiles.map(([, off]) => off));
  const to = Math.max(...tiles.map(([len, off]) => off + len));
  const heapAt = dataAt + (cards.get('THEAP') ?? cards.get('NAXIS1') * cards.get('NAXIS2'));
  const heap = new Uint8Array(await fetchRange(url, heapAt + from, heapAt + to - 1, signal));

  const values = new Int32Array(rows * nx);
  tiles.forEach(([len, off], r) => {
    values.set(riceDecode(heap.subarray(off - from, off - from + len), nx, block), r * nx);
  });
  return { values, bytes: (inHead ? 0 : pointers.byteLength) + heap.byteLength };
}

/** Blank, in place, every pixel of the rows read that the pipeline flagged. */
function maskFlagged(plane, read) {
  const n = Math.min(plane.length, read.values.length);
  let masked = 0;
  for (let k = 0; k < n; k++) {
    if (read.values[k] & FLAG_MASK) { plane[k] = NaN; masked += 1; }
  }
  return { bytes: read.bytes, masked };
}

/**
 * Detector-pixel bounding box that covers the whole output grid.
 * Sampled around the grid border rather than at four corners, because SIP
 * distortion bows the edges outward near the detector rim.
 */
export function sourceBounds(wcs, grid) {
  let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
  let hits = 0;
  const w = grid.width - 1;
  const h = grid.height - 1;
  const steps = 16;
  for (let s = 0; s <= steps; s++) {
    const u = (s / steps) * w;
    const v = (s / steps) * h;
    for (const [i, j] of [[u, 0], [u, h], [0, v], [w, v], [w / 2, h / 2]]) {
      const [ra, dec] = grid.indexToWorld(i, j);
      const p = wcs.worldToPix(ra, dec);
      if (!p) continue;
      hits++;
      if (p[0] < x0) x0 = p[0];
      if (p[0] > x1) x1 = p[0];
      if (p[1] < y0) y0 = p[1];
      if (p[1] > y1) y1 = p[1];
    }
  }
  return hits ? { x0, x1, y0, y1 } : null;
}

/**
 * The detector rows a grid falls on, with the box of detector pixels that
 * covers it. `margin` rows are added above and below: one is what bilinear
 * sampling needs; a ready-made field keeps a few more, so a field opened a
 * hair off its centre still finds every pixel it samples.
 */
function rowsFor(wcs, grid, nx, ny, margin = 1) {
  const box = sourceBounds(wcs, grid);
  if (!box) return null;
  const rowFrom = Math.max(1, Math.floor(box.y0) - margin);
  const rowTo = Math.min(ny, Math.ceil(box.y1) + margin);
  if (rowTo < rowFrom || box.x1 < 1 || box.x0 > nx) return null;
  return { box, rowFrom, rowTo };
}

/**
 * Read one visit's detector pixels under a grid: the rows it falls on, whole,
 * with the pipeline's flagged pixels blanked, and the FLAGS rows beside them.
 * Returns null when the frame does not reach the grid. This is everything a
 * stamp is made from (see resampleSource); tools/bake-fields.mjs keeps it for
 * the ready-made fields, cut to the columns the field needs.
 */
export async function readSource(url, grid, { signal, mask = true, onHeader, margin = 1, flags = true } = {}) {
  // The flags' header, read beside the image header when that is still to
  // be read (see FLAGS_AHEAD_FROM). `flags: false` reads no FLAGS at all: a
  // quick look that is shown at once and replaced by a masked read after.
  const flagsAhead = !flags || headers.has(url) ? null : fetchRange(url, FLAGS_AHEAD_FROM, FLAGS_AHEAD_TO - 1, signal, AHEAD_CACHE);
  flagsAhead?.catch(() => {});
  const hdu = await readImageHDU(url, signal);
  // The header is in: what is left is the visit's bulk, its rows.
  onHeader?.();
  const cards = hdu.cards;
  const wcs = new WCS(cards);
  const nx = cards.get('NAXIS1');
  const ny = cards.get('NAXIS2');
  const bitpix = cards.get('BITPIX');
  const bytesPerPixel = Math.abs(bitpix) / 8;
  // A header that does not describe a plane of pixels is not read on from.
  if (!(nx > 0 && ny > 0 && Number.isInteger(nx) && Number.isInteger(ny)) || ![8, 16, 32, -32, -64].includes(bitpix)) {
    throw fault(`no image plane described on ${url}`, { retry: false });
  }

  const span = rowsFor(wcs, grid, nx, ny, margin);
  if (!span) return null;
  const { rowFrom, rowTo } = span;

  const rows = rowTo - rowFrom + 1;
  const byteStart = hdu.dataStart + (rowFrom - 1) * nx * bytesPerPixel;
  const byteEnd = hdu.dataStart + rowTo * nx * bytesPerPixel - 1;
  // The same rows of the FLAGS plane, asked for at the same moment. A frame
  // whose flags cannot be read is still shown, and says so through
  // `flagged: null`; only a cancelled read stops the frame.
  const flagsRead = (flags ? readFlags(url, hdu, rowFrom, rowTo, nx, signal, flagsAhead) : Promise.resolve(null)).catch((err) => {
    if (err?.name === 'AbortError') throw err;
    return null;
  });
  // If the image read fails first, the flags promise must not be left to
  // reject with nobody listening.
  flagsRead.catch(() => {});
  const raw = await fetchRange(url, byteStart, byteEnd, signal);
  const plane = decodePixels(raw, 0, rows * nx, bitpix, {
    bzero: cards.get('BZERO') ?? 0,
    bscale: cards.get('BSCALE') ?? 1,
  });
  // A pixel the pipeline has already called bad is a hole here too — filled
  // from its good neighbours below — instead of a bright point waiting to be
  // "found".
  // `mask: false` is for the tools that calibrate against a flagged pixel.
  const read = await flagsRead;
  const flagged = read && mask ? maskFlagged(plane, read) : null;
  return {
    cards, wcs, nx, ny, dataStart: hdu.dataStart, dataBytes: hdu.dataBytes ?? null,
    // The pixels held: `rows` detector rows from `rowFrom` (1-based), `cols`
    // columns from `colFrom` (0-based); here every column of each row.
    plane, flags: read?.values ?? null, rowFrom, rows, colFrom: 0, cols: nx,
    // Pixels the mask blanked, per row held, every column counted.
    maskedPerRow: flagged ? maskedByRow(plane, nx, rows) : null,
    bytesRead: raw.byteLength + (flagged?.bytes ?? 0),
  };
}

/** How many blank pixels each row holds, so any span of rows can be counted again. */
function maskedByRow(plane, nx, rows) {
  const out = new Uint32Array(rows);
  for (let r = 0; r < rows; r++) {
    let n = 0;
    for (let c = 0; c < nx; c++) if (plane[r * nx + c] !== plane[r * nx + c]) n++;
    out[r] = n;
  }
  return out;
}

/**
 * Put a visit's detector pixels onto a grid: what loadStamp returns, from
 * what readSource read or what a ready-made field kept. Every test of
 * whether a sample falls on the detector is made against the rows this grid
 * itself would read, so a source that holds more of the detector than the
 * grid needs (a ready-made field, cut for the widest screen) gives the very
 * same stamp as a read made for this grid. A source that holds less throws
 * (`uncovered`): the caller reads the visit from the archive instead.
 */
export function resampleSource(src, grid, { minCoverage = 0.15 } = {}) {
  const { wcs, nx, ny, plane, cols, colFrom: col0 } = src;
  const span = rowsFor(wcs, grid, nx, ny);
  if (!span) return null;
  const { box, rowFrom, rowTo } = span;
  const rows = rowTo - rowFrom + 1;
  // The detector columns this grid's noise is taken over (0-based), and the
  // widest its samples can reach: one past the box on either side.
  const colFrom = Math.max(0, Math.floor(box.x0) - 1);
  const colTo = Math.min(nx - 1, Math.ceil(box.x1) - 1);
  const firstCol = Math.max(0, Math.floor(box.x0) - 2);
  const lastCol = Math.min(nx - 1, Math.ceil(box.x1));
  if (rowFrom < src.rowFrom || rowTo > src.rowFrom + src.rows - 1 || firstCol < col0 || lastCol > col0 + cols - 1) {
    throw fault('the kept pixels do not cover this grid', { retry: false, uncovered: true });
  }
  // Where detector row r and column c (both 0-based) sit in the source.
  const rowShift = src.rowFrom - 1;
  const at = (r, c) => (r - rowShift) * cols + (c - col0);
  const flagRows = src.flags;

  // Pixels the mask blanked over this grid's rows, every column counted.
  let masked = null;
  if (src.maskedPerRow) {
    masked = 0;
    for (let r = rowFrom; r <= rowTo; r++) masked += src.maskedPerRow[r - src.rowFrom];
  }

  // The sky noise of the detector's own pixels, over the columns the field
  // covers. The depth is a statement about detector pixels (6.15″, the pixel
  // solid angle it is converted through), and the resampled grid is smoother
  // than they are: bilinear interpolation averages neighbours and reads about
  // a third low, which made every quoted depth ~0.4 mag too deep.
  const patch = new Float32Array(Math.max(0, colTo - colFrom + 1) * rows);
  let n = 0;
  for (let r = rowFrom - 1; r < rowTo; r++) {
    for (let c = colFrom; c <= colTo; c++) patch[n++] = plane[at(r, c)];
  }
  const detectorSigma = skySigma(patch.subarray(0, n));

  // Bilinear sample, falling back to the nearest valid neighbour around bad pixels.
  const gw = grid.width;
  const gh = grid.height;
  const out = new Float32Array(gw * gh).fill(NaN);
  const quality = new Uint8Array(gw * gh);
  let overflow = 0;
  let inside = 0;
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const [ra, dec] = grid.indexToWorld(i, j);
      const p = wcs.worldToPix(ra, dec);
      if (!p) continue;
      const fx = p[0] - 1; // to 0-based array space
      const fy = p[1] - 1 - (rowFrom - 1);
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      if (ix < 0 || iy < 0 || ix + 1 >= nx || iy + 1 >= rows) continue;
      if (p[0] < 1 || p[0] > nx || p[1] < 1 || p[1] > ny) continue;

      const tx = fx - ix;
      const ty = fy - iy;
      const base = at(iy + rowFrom - 1, ix);
      const nearest = base + (tx >= 0.5 ? 1 : 0) + (ty >= 0.5 ? cols : 0);
      let q = plane[nearest] === plane[nearest] ? 0 : QUALITY.HOLE;
      if (flagRows && flagRows[nearest] & (1 << OVERFLOW_BIT)) { q |= QUALITY.OVERFLOW; overflow++; }
      if (flagRows && flagRows[nearest] & (1 << GHOST_BIT)) q |= QUALITY.GHOST;
      quality[j * gw + i] = q;
      const a = plane[base];
      const b = plane[base + 1];
      const c = plane[base + cols];
      const d = plane[base + cols + 1];

      let value;
      if (a === a && b === b && c === c && d === d) {
        value = a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty;
      } else {
        const near = [[a, (1 - tx) * (1 - ty)], [b, tx * (1 - ty)], [c, (1 - tx) * ty], [d, tx * ty]]
          .filter((e) => e[0] === e[0])
          .sort((m, n2) => n2[1] - m[1]);
        if (!near.length) continue;
        value = near[0][0];
      }
      out[j * gw + i] = value;
      inside++;
    }
  }

  const coverage = inside / (gw * gh);
  if (coverage < minCoverage) return null;

  const { cards } = src;
  return {
    data: out,
    // Per sample: QUALITY.OVERFLOW where the nearest detector pixel saturated,
    // QUALITY.HOLE where it holds no value (masked, or blanked by the pipeline),
    // QUALITY.GHOST where the pipeline marked an optical ghost.
    quality,
    width: gw,
    height: gh,
    coverage,
    wcs,
    // The detector's own pixels under the field, kept for the one test that
    // must not be read through the resampling: whether a flash is a star's
    // shape or a single pixel (sharpness.js). A fraction of the visit's own
    // bytes: the grid is cut a few times finer than the detector.
    detector: { data: patch, width: colTo - colFrom + 1, height: rows, x0: colFrom + 1, y0: rowFrom, wcs },
    meta: {
      obsId: String(cards.get('OBSID') ?? '').trim(),
      dateObs: String(cards.get('DATE-OBS') ?? '').trim(),
      mjd: cards.get('MJD-OBS'),
      detector: cards.get('DETECTOR'),
      unit: String(cards.get('BUNIT') ?? '').trim(),
      exposure: cards.get('EXPTIME') ?? cards.get('EFFEXPTM') ?? null,
      rollDeg: wcs.rollDeg,
      pixelScale: wcs.scale * 3600,
      bytesRead: src.bytesRead,
      flaggedPixels: masked,
      // Grid samples on saturated detector pixels; null when FLAGS was not read.
      overflowSamples: flagRows ? overflow : null,
      detectorSigma,
    },
  };
}

/**
 * Fetch and resample one epoch.
 * Returns null when the frame does not actually overlap the requested field.
 */
export async function loadStamp(url, grid, { signal, minCoverage = 0.15, mask = true, onHeader, flags = true } = {}) {
  const src = await readSource(url, grid, { signal, mask, onHeader, flags });
  return src && resampleSource(src, grid, { minCoverage });
}

/**
 * The WCS-WAVE table is the last extension of a Level-2 file: one header block
 * and one block of data, whatever the band. Asking for the file's last two
 * blocks reads it without knowing how long the file is.
 */
const WAVE_TAIL_BYTES = 2 * 2880;

function fetchTail(url, bytes, signal) {
  return withRetry(async (attempt) => {
    const at = onHost(url, attempt);
    const res = await fetchFrame(at, {
      headers: { Range: `bytes=-${bytes}` },
      signal: deadline(signal, FRAME_DEADLINE_MS),
    }, attempt);
    if (!res.ok) throw fault(`${res.status} ${res.statusText} on ${at}`, { status: res.status });
    // Anything but a partial answer would be the whole 70 MB file.
    if (res.status !== 206) throw fault(`Range not honoured (HTTP ${res.status}) on ${at}`, { retry: false });
    return checked(res, await res.arrayBuffer(), null, bytes, at);
  }, { signal, tries: RANGE_TRIES });
}

/**
 * The wavelength one exposure saw a sky position at: the detector pixel the
 * position falls on, looked up in the file's own WCS-WAVE table. About 70 KB
 * of the file. Returns null when the file has no such table at its end or the
 * position is off the detector — never a guess.
 */
export async function loadWavelength(url, ra, dec, { signal } = {}) {
  const [hdu, table] = await Promise.all([
    readImageHDU(url, signal),
    remembered(waveTables, url, async () => parseWaveTable(await fetchTail(url, WAVE_TAIL_BYTES, signal))),
  ]);
  const pix = new WCS(hdu.cards).worldToPix(ra, dec);
  return pix ? wavelengthAt(table, pix[0], pix[1]) : null;
}

/** A file's WCS-WAVE table, read once (see loadWavelength); null when it has none. */
export function loadWaveTable(url, { signal } = {}) {
  return remembered(waveTables, url, async () => parseWaveTable(await fetchTail(url, WAVE_TAIL_BYTES, signal)));
}

/**
 * What a ready-made field already holds of a file (its image header and its
 * wavelength table, see fieldstore.js), taken as read: a wavelength at a
 * mark, or a read of the same file at another size, then asks the archive
 * for nothing it has already given.
 */
export function knowFile(url, { cards, dataStart, dataBytes, waveTable }) {
  if (!headers.has(url) && cards && Number.isFinite(dataStart)) {
    headers.set(url, Promise.resolve({ name: 'IMAGE', cards, dataStart, dataBytes }));
  }
  if (!waveTables.has(url) && waveTable !== undefined) waveTables.set(url, Promise.resolve(waveTable));
}
