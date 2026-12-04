import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sliceQuery, gaiaStarOf, GAIA_G_LIMIT, GAIA_SCALE } from '../tools/build-fly-gaia.mjs';
import { packGcns, readGcns } from '../public/js/fly/gcns.js';
import { pickRingSample } from '../public/js/fly/cloud.js';

const near = (a, b, tol) => Math.abs(a - b) <= tol;

test('a slice asks for bright stars with good parallaxes between 100 pc and 3.3 kpc', () => {
  const q = sliceQuery(30, 35);
  assert.match(q, new RegExp(`phot_g_mean_mag < ${GAIA_G_LIMIT}`));
  assert.match(q, /parallax_over_error > 10/);
  assert.match(q, /parallax >= 0\.3 AND parallax < 10/);
  assert.match(q, /ra >= 30 AND ra < 35/);
});

test('a star is placed at one over its parallax, and kept to a tenth of a parsec', () => {
  const s = gaiaStarOf('10,20,0.5,1.2');
  assert.ok(near(Math.hypot(...s.pos), 2000, 1e-9));
  assert.equal(gaiaStarOf('10,20,,1.2'), null);
  const g = readGcns(packGcns([s], GAIA_SCALE).buffer, 1, GAIA_SCALE);
  assert.ok(near(Math.hypot(g.pos[0], g.pos[1], g.pos[2]), 2000, 0.1));
});

test('a ring is named at its best place, and keeps it until another is clearly better', () => {
  const scores = Float64Array.from([10, 50, 48, -Infinity]);
  assert.equal(pickRingSample(scores, -1, 30), 1);
  // The one before is within the margin: it stays.
  assert.equal(pickRingSample(scores, 2, 30), 2);
  assert.equal(pickRingSample(scores, 0, 30), 1);
  // Gone off the screen: the best takes over.
  assert.equal(pickRingSample(scores, 3, 30), 1);
  assert.equal(pickRingSample(Float64Array.from([-Infinity]), -1, 30), -1);
});
