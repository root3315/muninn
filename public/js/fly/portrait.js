/**
 * portrait.js — what a star or a brown dwarf looks like, beside one we know.
 *
 * A point of light in a frame says little about the thing itself. Beside it
 * the card draws the body to scale with the Sun, Jupiter or the Earth, in
 * the colour its temperature gives it, darkened toward its edge the way a
 * star's disc is. Nothing here is a picture of the surface: no star but the
 * Sun has its disc resolved like this, so the drawing says only what the
 * numbers say (size and temperature), and the caption says it is drawn.
 *
 * A body too cold to shine in visible light (WISE 0855) is drawn dark at its
 * size: what SPHEREx sees of it is heat, near 4.6 µm, not a colour.
 */

import { kelvinColour } from '../starcolour.js';

/** Jupiter's and the Earth's equatorial radii, in solar radii (71,492, 6,378 and 695,700 km). */
export const R_JUPITER = 71492 / 695700;
export const R_EARTH = 6378 / 695700;

/** Below this share of the tallest disc a body is drawn as a dot, so it is still there. */
const DOT = 0.012;

/**
 * The bodies to draw beside one of `radius` solar radii, largest first: the
 * Sun for a star, Jupiter for anything not far above Jupiter's size, and the
 * Earth beside a body no bigger than Jupiter. One or two, never more.
 */
export function referencesFor(radius) {
  const refs = [];
  if (radius >= 0.12) refs.push({ key: 'sun', radius: 1 });
  if (radius < 0.5) refs.push({ key: 'jupiter', radius: R_JUPITER });
  if (radius < 0.12) refs.push({ key: 'earth', radius: R_EARTH });
  return refs.slice(0, 2);
}

/**
 * Where each disc goes: bottom-aligned on one line, the tallest filling
 * `fill` of the height, the row centred. Every entry is { radius } in solar
 * radii; the answer gives each a centre x, y and radius r in pixels.
 */
export function layout(bodies, width, height, { fill = 0.72, gap = 0.08 } = {}) {
  const biggest = Math.max(...bodies.map((b) => b.radius));
  const scale = (height * fill) / (2 * biggest);
  const span = width * 0.9;
  const rs = bodies.map((b) => Math.max(b.radius * scale, height * DOT));
  // Too wide for the row: shrink everything together, never one alone.
  const want = rs.reduce((a, r) => a + 2 * r, 0) + gap * width * (rs.length - 1);
  const k = want > span ? span / want : 1;
  const rows = rs.map((r) => r * k);
  const used = rows.reduce((a, r) => a + 2 * r, 0) + gap * width * k * (rows.length - 1);
  const base = height * (0.5 + fill / 2);
  let x = (width - used) / 2;
  return rows.map((r) => {
    const at = { x: x + r, y: base - r, r };
    x += 2 * r + gap * width * k;
    return at;
  });
}

/** A star's disc: its colour, darker toward the edge (linear limb darkening, u = 0.6). */
function drawStar(ctx, { x, y, r }, kelvin) {
  const [cr, cg, cb] = kelvinColour(kelvin);
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  for (const mu of [1, 0.9, 0.75, 0.55, 0.3, 0]) {
    const edge = Math.sqrt(1 - mu * mu);
    const i = 1 - 0.6 * (1 - mu);
    g.addColorStop(edge, `rgb(${Math.round(cr * i)}, ${Math.round(cg * i)}, ${Math.round(cb * i)})`);
  }
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/** A body that gives no visible light: a dark disc, its edge just seen. */
function drawDark(ctx, { x, y, r }, rim) {
  const g = ctx.createRadialGradient(x - r * 0.25, y - r * 0.25, r * 0.1, x, y, r);
  g.addColorStop(0, 'rgb(46, 30, 28)');
  g.addColorStop(1, 'rgb(18, 12, 12)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = rim;
  ctx.lineWidth = 1;
  ctx.stroke();
}

/** One we know, as an outline: it is there for its size, not its look. */
function drawOutline(ctx, { x, y, r }, ink) {
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1;
  ctx.setLineDash(r > 6 ? [3, 3] : []);
  ctx.beginPath();
  ctx.arc(x, y, Math.max(r, 1.5), 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
}

/**
 * Draw the portrait into `canvas` (sized here to its CSS box). `body` is
 * { radius, kelvin, dark, name }; `names` maps 'sun' | 'jupiter' | 'earth'
 * to their names in the page's language; `ink` and `muted` are CSS colours.
 */
export function drawPortrait(canvas, body, { names, ink, muted }) {
  const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
  const cssW = canvas.clientWidth || 240;
  const cssH = canvas.clientHeight || 140;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const refs = referencesFor(body.radius);
  const all = [{ ...body, self: true }, ...refs].sort((a, b) => b.radius - a.radius);
  // Two lines are kept for the names: a name that would run into the one
  // before it drops to the second.
  const LINE = 13;
  const spots = layout(all, cssW, cssH - 2 * LINE - 4);
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const ends = [-Infinity, -Infinity];
  all.forEach((b, k) => {
    const at = spots[k];
    if (!b.self) drawOutline(ctx, at, muted);
    else if (b.dark) drawDark(ctx, at, muted);
    else drawStar(ctx, at, b.kelvin);
    const label = b.self ? body.name : names[b.key];
    const half = ctx.measureText(label).width / 2;
    const x = Math.min(cssW - half - 2, Math.max(half + 2, at.x));
    const line = x - half > ends[0] + 6 ? 0 : 1;
    ends[line] = x + half;
    ctx.fillStyle = b.self ? ink : muted;
    ctx.fillText(label, x, cssH - 2 * LINE - 2 + line * LINE);
  });
}
