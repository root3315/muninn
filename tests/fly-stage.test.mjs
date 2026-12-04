import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dwarfBase, methaneDepth, seedOf, starInk, portraitOf, stageLayout, frameWidth } from '../public/js/fly/stagecalc.js';
import { bodyFrame } from '../public/js/fly/portrait3d.js';
import { packGcns, readGcns, packColour, unpackColour, colourOfBpRp } from '../public/js/fly/gcns.js';
import { gcnsStarOf } from '../tools/build-fly-gcns.mjs';

const near = (a, b, tol) => Math.abs(a - b) <= tol;

test('a brown dwarf runs from plum through wine to ember as it warms', () => {
  assert.deepEqual(dwarfBase(300), [0.24, 0.12, 0.26]);
  dwarfBase(825).forEach((c, j) => assert.ok(near(c, [0.5, 0.15, 0.2][j], 1e-9)));
  assert.deepEqual(dwarfBase(2000), [0.92, 0.38, 0.14]);
});

test('methane is deep from T4 on unless measured', () => {
  assert.equal(methaneDepth(24), 0.75);
  assert.equal(methaneDepth(34), 0.75);
  assert.equal(methaneDepth(15), 0.1);
  assert.equal(methaneDepth(28, 0.3), 0.5);
  assert.equal(methaneDepth(28, 0.9), 0);
});

test('every body gets its own seed, and the same one each time', () => {
  assert.equal(seedOf('WISE 0855'), seedOf('WISE 0855'));
  assert.notEqual(seedOf('WISE 0855'), seedOf('Luhman 16'));
  assert.ok(seedOf('x') >= 0 && seedOf('x') < 1);
});

test('a star is orange when cool, white when warm, blue when hot', () => {
  assert.deepEqual(starInk(2000), [1, 0.45, 0.18]);
  const sun = starInk(5772);
  assert.ok(sun[2] > 0.52 && sun[2] < 0.92);
  assert.ok(starInk(15000)[2] === 1 && starInk(15000)[0] < 1);
});

test('each kind of portrait is set as the spec of its kind says', () => {
  const t7 = portraitOf({ kind: 'dwarf', kelvin: 800, type: 27, name: 'a' });
  assert.equal(t7.kind, 'dwarf');
  assert.equal(t7.methane, 0.75);
  assert.ok(t7.glowStrength > 0.25 && t7.glowStrength < 0.65);
  const rock = portraitOf({ kind: 'rock', name: 'b' });
  assert.equal(rock.glowStrength, 0);
  assert.ok(rock.spin > t7.spin);
  assert.equal(portraitOf({ kind: 'comet', name: 'c' }).glowStrength, 1.5);
  assert.equal(portraitOf({ kind: 'nothing', name: 'd' }).kind, 'plain');
});

test('the body’s frame is a rotation, its pole tilted on the view axis', () => {
  const m = bodyFrame(0.7, 0.22);
  // Columns are unit vectors at right angles.
  const col = (k) => [m[k * 3], m[k * 3 + 1], m[k * 3 + 2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (let k = 0; k < 3; k++) {
    assert.ok(near(dot(col(k), col(k)), 1, 1e-6));
    assert.ok(near(dot(col(k), col((k + 1) % 3)), 0, 1e-6));
  }
  // The view's vertical tilted by 0.22 rad is the body's pole: R · (−sin t, cos t, 0) = (0, 1, 0).
  const v = [-Math.sin(0.22), Math.cos(0.22), 0];
  const q = [0, 1, 2].map((row) => m[row] * v[0] + m[3 + row] * v[1] + m[6 + row] * v[2]);
  q.forEach((c, j) => assert.ok(near(c, [0, 1, 0][j], 1e-6)));
});

test('the stage’s squares sit side by side in the free part, or the frame alone when narrow', () => {
  const wide = stageLayout({ w: 1440, h: 800, right: 420, top: 16, bottom: 200 });
  assert.ok(wide.size >= 150 && wide.size <= 380 && wide.size <= 0.42 * 800);
  assert.equal(wide.portrait.x - wide.frame.x, wide.size + 40);
  assert.ok(wide.portrait.x + wide.size <= 1440 - 420);
  const narrow = stageLayout({ w: 800, h: 700, right: 0, bottom: 150 });
  assert.equal(narrow.portrait, null);
  assert.equal(stageLayout({ w: 1440, h: 800, both: false }).portrait, null);
  assert.deepEqual(frameWidth(0.1), { n: 6, unit: 'arcmin' });
  assert.deepEqual(frameWidth(0.0347), { n: 125, unit: 'arcsec' });
});

test('Gaia’s nearby stars pack into seven bytes each and read back', () => {
  const stars = [{ pos: [12.345, -67.89, 0.004], bprp: 2.7 }, { pos: [99.99, 0, -99.99], bprp: NaN }];
  const bytes = packGcns(stars);
  assert.equal(bytes.byteLength, 14);
  const g = readGcns(bytes.buffer, 0.3);
  assert.equal(g.count, 2);
  assert.ok(near(g.pos[0], 12.35, 1e-3) && near(g.pos[1], -67.89, 1e-3));
  assert.ok(near(g.col[3], 0.3, 1e-6));
  assert.ok(near(unpackColour(packColour(2.7)), 2.7, 0.0125));
  assert.ok(Number.isNaN(unpackColour(packColour(NaN))));
  // Red for a cool M dwarf, pale blue for a hot star.
  assert.ok(colourOfBpRp(3)[0] > colourOfBpRp(3)[2]);
  assert.ok(colourOfBpRp(-0.4)[2] > colourOfBpRp(-0.4)[0]);
  const s = gcnsStarOf(['10.0', '-20.0', '0.050', '12.1', '10.0']);
  assert.ok(near(Math.hypot(...s.pos), 50, 1e-9) && near(s.bprp, 2.1, 1e-9));
  assert.equal(gcnsStarOf(['10', '20', '', '1', '1']), null);
});

import { visitCandidates, standInUrl } from '../public/js/fly/stagecalc.js';
import { cutoutLimits } from '../public/js/render.js';

test('the first visits read: the first few for a fixed place, only its own day for a moving body', () => {
  const visits = [{ mjd: 10 }, { mjd: 20 }, { mjd: 30.4 }, { mjd: 30.9 }, { mjd: 40 }, { mjd: 50 }];
  assert.deepEqual(visitCandidates(visits, null, { count: 4 }).map((v) => v.mjd), [10, 20, 30.4, 30.9]);
  assert.deepEqual(visitCandidates(visits, 31, { count: 4, sameDay: 1 }).map((v) => v.mjd), [30.9, 30.4]);
  assert.deepEqual(visitCandidates(visits, 70, { sameDay: 1 }), []);
});

test('the stand-in is unWISE’s cutout of the same window', () => {
  const url = new URL(standInUrl(126.39813, 2.10225, 2 / 60, 128));
  assert.equal(url.hostname, 'www.legacysurvey.org');
  assert.equal(url.searchParams.get('layer'), 'unwise-neo7');
  assert.ok(near(Number(url.searchParams.get('pixscale')) * 128, 120, 0.2));
});

test('a cutout keeps the sky’s grain: black under the sky, white short of a bright core', () => {
  // Sky of mean 1 and σ about 0.1, with a bright star in 2 % of the pixels.
  const sky = Float32Array.from({ length: 10000 }, (_, i) => (i < 200 ? 5000 : 1 + 0.1 * Math.sin(i * 12.9898) * 1.7));
  sky.sort();
  const { lo, hi, median, sigma } = cutoutLimits(sky);
  assert.ok(lo < median && near(median - lo, sigma, 1e-6));
  // The white point is not the star's core but a few tens of σ over the sky.
  assert.ok(hi <= median + 80 * sigma + 1e-6 && hi >= median + 15 * sigma - 1e-6);
});
