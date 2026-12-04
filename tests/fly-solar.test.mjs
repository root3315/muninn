import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readBodies, bodiesGain, stopForBody, dateOfMjd, KINDS } from '../public/js/fly/smallbodies.js';
import { comovingPc, readGalaxies, galaxyLook } from '../public/js/fly/galaxies.js';
import { parseIpac, chooseVisit, separationArcsec, heliocentricAt } from '../tools/build-fly-smallbodies.mjs';
import { galaxyOf } from '../tools/build-fly-galaxies.mjs';

const near = (a, b, tol) => Math.abs(a - b) <= tol;
const AU_PC = 1 / 206264.806;

/** A MOST answer in its own layout: a header, then fixed columns under bars. */
function mostTable(shots) {
  const cols = ['ra_obj', 'dec_obj', 'sun_dist', 'geo_dist', 'vmag', 'productid', 'mjd_start'];
  const w = 18;
  const bar = `|${cols.map((c) => c.padStart(w - 1)).join('|')}|`;
  const lines = shots.map((s) => ` ${cols.map((c) => String(s[c]).padStart(w - 1)).join(' ')} `);
  return ['\\object_name = "588 Achilles"', bar, `|${cols.map(() => 'double'.padStart(w - 1)).join('|')}|`, ...lines].join('\n');
}

const shot = (mjd, ra, dec, band = 'D3', v = 15.6) => ({ ra_obj: ra, dec_obj: dec, sun_dist: 4.9, geo_dist: 4.3, vmag: v, productid: band, mjd_start: mjd });

test('MOST’s table is read by its columns', () => {
  const rows = parseIpac(mostTable([shot(60789.89, 155.2791, 4.0843)]));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ra_obj, '155.2791');
  assert.equal(rows[0].productid, 'D3');
  assert.equal(rows[0].mjd_start, '60789.89');
});

test('a visit is three exposures or more within half a day of each other, moving 40″ to 420″', () => {
  // Six detectors a shot share one time: they count once.
  const visit = [0, 0.1, 0.2].flatMap((d, k) => ['D1', 'D2'].map((band) => shot(60800 + d, 10 + k * 0.01, 0, band, 16 - k * 0.1)));
  const slow = [0, 0.1, 0.2].map((d) => shot(60900 + d, 50, 0));
  const v = chooseVisit(parseIpac(mostTable([...visit, ...slow])));
  assert.equal(v.n, 3);
  assert.ok(near(v.moved, 72, 0.5), String(v.moved));
  assert.ok(near(v.hours, 4.8, 1e-6));
  assert.equal(v.band, 'D1');
  // Two shots are not a visit; nor is one too fast for a field.
  assert.equal(chooseVisit(parseIpac(mostTable([shot(1, 0, 0), shot(1.1, 0.02, 0)]))), null);
  assert.equal(chooseVisit(parseIpac(mostTable([0, 0.1, 0.2].map((d, k) => shot(2 + d, k * 0.1, 0))))), null);
  assert.ok(near(separationArcsec({ ra: 0, dec: 0 }, { ra: 0, dec: 1 }), 3600, 1e-6));
});

test('a body is placed at the Earth plus its line of sight, at the distance MOST gives from the Sun', () => {
  // 588 Achilles on 2025-04-24, as MOST had it: 4.9159 au from the Sun.
  const p = heliocentricAt(60789.893574225, 155.279146, 4.084254, 4.3239);
  assert.ok(near(Math.hypot(...p), 4.9159, 2e-3));
});

test('the list is read into dots, each kind its colour and the rare ones larger', () => {
  const b = readBodies({
    columns: ['name', 'kind', 'x', 'y', 'z', 'sun'],
    rows: [['(588) Achilles', 'trojan', 1, 2, 3, 5.2], ['1P/Halley', 'comet', 0, 0, 1, 1]],
  });
  assert.equal(b.count, 2);
  assert.ok(near(b.pos[1] / (2 * AU_PC), 1, 1e-6));
  assert.deepEqual([...b.col.slice(0, 3)].map((c) => Number(c.toFixed(3))), KINDS.trojan.ink);
  assert.ok(b.size[1] > b.size[0]);
  assert.equal(b.rows[0].name, '(588) Achilles');
});

test('the bodies fade out past 250 au, and are not strewn over the Earth’s own sky', () => {
  assert.equal(bodiesGain(15, 15), 1);
  assert.equal(bodiesGain(2000, 2000), 0);
  assert.ok(bodiesGain(700, 700) > 0 && bodiesGain(700, 700) < 1);
  assert.equal(bodiesGain(1, 0.001), 0);
  assert.equal(stopForBody(1), 0.35);
  assert.ok(near(stopForBody(5.2), 1.144, 1e-9));
  assert.equal(dateOfMjd(60789.5).toISOString(), '2025-04-24T12:00:00.000Z');
});

test('a redshift becomes a comoving distance in flat ΛCDM', () => {
  // Low z: the Hubble law, cz/H0.
  assert.ok(near(comovingPc(0.01) / 1e6, (299792.458 * 0.01) / 67.7, 0.4));
  // z = 0.1: about 432 Mpc for H0 = 67.7, Ωm = 0.31.
  assert.ok(near(comovingPc(0.1) / 1e6, 432.3, 1));
  assert.equal(comovingPc(0), 0);
});

test('a galaxy row is placed by its redshift, and one coming towards us is left out', () => {
  const g = galaxyOf(['00473313-2517196', '11.888', '-25.288', '4.0', '243']);
  assert.ok(near(Math.hypot(...g.pos) / 1e6, comovingPc(243 / 299792.458) / 1e6, 1e-9));
  assert.equal(g.k, 4);
  assert.equal(galaxyOf(['x', '10', '10', '5', '-300']), null);
  assert.equal(galaxyOf(['x', '10', '10', '5', '']), null);
  const packed = new Float32Array([1, 2, 3, 9.5, 4, 5, 6, NaN]);
  const read = readGalaxies(packed.buffer);
  assert.equal(read.count, 2);
  assert.deepEqual([...read.pos.slice(3)], [4, 5, 6]);
  assert.ok(Number.isNaN(read.k[1]));
  assert.ok(galaxyLook(6).size > galaxyLook(11).size && galaxyLook(NaN).size === 2);
});
