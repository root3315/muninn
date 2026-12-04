import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  packDwarfs, readDwarfs, DWARF_BYTES, typeColour, CLASS_INK, ringLabelAlpha, dwarfPointPx, dwarfLayerGain,
  orbitPose, orbitOfView, angleBetween, flightAt, stopFor, nearestOnScreen, PITCH_LIMIT,
} from '../public/js/fly/cloud.js';
import { galacticFrame } from '../public/js/fly/galaxy.js';
import { direction } from '../public/js/gate.js';
import { parseCsv, basisOf, dwarfOf } from '../tools/build-fly-dwarfs.mjs';

const near = (a, b, tol) => Math.abs(a - b) <= tol;
const len = (a) => Math.hypot(...a);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const frame = galacticFrame(direction(266.405, -28.936), direction(192.8595, 27.1283));

test('a packed dwarf reads back where its RA, Dec and distance put it', () => {
  const rows = [
    { ra: 133.8183, dec: -7.2477, pc: 2.278, type: 34, basis: 'plx' },
    { ra: 0.0432, dec: 11.602, pc: 96, type: 21.5, basis: 'W2' },
  ];
  const bytes = packDwarfs(rows);
  assert.equal(bytes.byteLength, rows.length * DWARF_BYTES);
  const d = readDwarfs(bytes.buffer);
  assert.equal(d.count, 2);
  const wise = [d.pos[0], d.pos[1], d.pos[2]];
  const want = direction(133.8183, -7.2477).map((c) => c * 2.278);
  wise.forEach((c, j) => assert.ok(near(c, want[j], 1e-5), `${c} ${want[j]}`));
  assert.ok(near(d.pc[1], 96, 1e-4));
  assert.deepEqual([...d.type], [34, 21.5]);
  assert.deepEqual([...d.basis], [0, 1]);
});

test('the shipped file holds every dwarf its names list does, each with a distance', () => {
  const bin = readFileSync(new URL('../public/data/fly/dwarfs.bin', import.meta.url));
  const info = JSON.parse(readFileSync(new URL('../public/data/fly/dwarfs.json', import.meta.url), 'utf8'));
  const d = readDwarfs(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
  assert.equal(d.count, info.count);
  assert.equal(info.rows.length, info.count);
  for (let k = 0; k < d.count; k++) assert.ok(d.pc[k] > 0 && d.type[k] >= 0 && d.type[k] < 50, `row ${k}`);
  // WISE 0855, the coldest known, is in it at its parallax distance.
  const k = info.rows.findIndex(([name]) => name.startsWith('WISE J085510'));
  assert.ok(k >= 0 && near(d.pc[k], 2.28, 0.01) && d.basis[k] === 0 && d.type[k] >= 30);
});

test('a sheet row becomes a dwarf only with a place, a type and a distance', () => {
  const [head, ...body] = parseCsv('name,ra_j2000_formula,dec_j2000_formula,dist_formula,disterr_formula,dist_formula_source,sptnum_formula,sptnum_opt_formula,spt_opt,spt_ir\n'
    + '"Luhman 16",162.3288,-53.3195,1.998,0.0004,dist_plx_formula,18,18,"L8+T1.5","L7.5+T0.5"\n'
    + 'X,1,2,96,14,dist_W2_formula_young,21.5,NaN,null,T1.5\n'
    + 'esd,3,4,145,8,dist_Ks_2MASS_formula,-10,-10,esdL0,null\n'
    + 'none,5,6,NaN,NaN,null_no_spt,NaN,NaN,null,null\r\n');
  const rows = body.map((cells) => Object.fromEntries(head.map((h, j) => [h, cells[j]])));
  const [luhman, young, esd, none] = rows.map(dwarfOf);
  assert.equal(luhman.name, 'Luhman 16');
  assert.equal(luhman.spt, 'L8+T1.5');
  assert.equal(luhman.basis, 'plx');
  assert.equal(young.spt, 'T1.5');
  assert.equal(young.basis, 'W2');
  assert.equal(young.err, 14);
  // A subdwarf's number is negative in the sheet; its class is the same.
  assert.equal(esd.type, 10);
  assert.equal(esd.basis, 'K');
  assert.equal(none, null);
  assert.equal(basisOf('dist_J_MKO_formula'), 'J');
  assert.equal(basisOf('null_no_phot'), null);
});

test('the colours run M orange, L red, T magenta, Y violet, blending across each boundary', () => {
  assert.deepEqual(typeColour(5), CLASS_INK.M);
  assert.deepEqual(typeColour(15), CLASS_INK.L);
  assert.deepEqual(typeColour(25), CLASS_INK.T);
  assert.deepEqual(typeColour(35), CLASS_INK.Y);
  // Halfway at L0, and continuous on either side of it.
  typeColour(10).forEach((c, j) => assert.ok(near(c, (CLASS_INK.M[j] + CLASS_INK.L[j]) / 2, 1e-9)));
  const a = typeColour(11.49);
  const b = typeColour(11.51);
  a.forEach((c, j) => assert.ok(near(c, b[j], 0.02)));
  assert.deepEqual(typeColour(8.4), CLASS_INK.M);
});

test('a ring is named only from 0.7 to 12 times its radius out', () => {
  assert.equal(ringLabelAlpha(1, 30.7), 0);
  assert.equal(ringLabelAlpha(30.7 * 0.6, 30.7), 0);
  assert.equal(ringLabelAlpha(30.7 * 2, 30.7), 1);
  assert.equal(ringLabelAlpha(30.7 * 10, 30.7), 1);
  assert.equal(ringLabelAlpha(30.7 * 14, 30.7), 0);
  assert.ok(ringLabelAlpha(30.7 * 0.73, 30.7) > 0 && ringLabelAlpha(30.7 * 0.73, 30.7) < 1);
});

test('the dots step down in size, and the cloud fades out from the Galaxy’s scale', () => {
  assert.equal(dwarfPointPx(100), 6.5);
  assert.equal(dwarfPointPx(1000), 4);
  assert.equal(dwarfPointPx(5000), 2.4);
  assert.equal(dwarfLayerGain(0.001), 0);
  assert.equal(dwarfLayerGain(100), 1);
  assert.ok(near(dwarfLayerGain(20000), 0.015, 1e-9));
});

test('an orbit looks at its focus from its distance, the Galaxy’s north up the screen', () => {
  const o = { focus: [3, -2, 1], yaw: 0.7, pitch: 0.5, dist: 100 };
  const { eye, F, U } = orbitPose(frame, o);
  assert.ok(near(len(eye.map((c, j) => c - o.focus[j])), 100, 1e-9));
  const toFocus = o.focus.map((c, j) => (c - eye[j]) / 100);
  F.forEach((c, j) => assert.ok(near(c, toFocus[j], 1e-12)));
  assert.ok(near(dot(F, U), 0, 1e-12) && near(len(U), 1, 1e-12) && dot(U, frame.pole) > 0);
  // Above the plane by its pitch.
  assert.ok(near(Math.asin(-dot(F, frame.pole)), 0.5, 1e-12));
  // And read back from the view it gives.
  const back = orbitOfView(frame, eye, F, 100);
  assert.ok(near(back.yaw, 0.7, 1e-9) && near(back.pitch, 0.5, 1e-9));
  back.focus.forEach((c, j) => assert.ok(near(c, o.focus[j], 1e-9)));
  // Straight down is held short of the pole.
  assert.equal(orbitOfView(frame, [0, 0, 0], frame.pole.map((c) => -c), 1).pitch, PITCH_LIMIT);
});

test('a flight goes the short way round, and in log terms of distance', () => {
  assert.ok(near(angleBetween(3, -3), 2 * Math.PI - 6, 1e-12));
  assert.ok(near(angleBetween(-3, 3), 6 - 2 * Math.PI, 1e-12));
  const from = { focus: [0, 0, 0], dist: 1 };
  const out = { focus: [10, 0, 0], dist: 10000 };
  // Going out: the camera pulls back first, the focus only starts at 35 %.
  const early = flightAt(from, out, 0.3);
  assert.equal(early.focus[0], 0);
  assert.ok(early.dist > 10);
  assert.ok(near(flightAt(from, out, 0.67 / 2).dist, 100, 1e-9));
  // Coming in: the focus moves first and is there by 60 %, the distance only from 15 %.
  const inward = flightAt(out, from, 0.1);
  assert.ok(near(inward.dist, 10000, 1e-6));
  assert.ok(inward.focus[0] < 10);
  assert.ok(near(flightAt(out, from, 0.6).focus[0], 0, 1e-12));
  const end = flightAt(out, from, 1);
  assert.ok(near(end.dist, 1, 1e-9));
});

test('a dwarf is stopped at 3.5 pc, or a quarter of a percent of its distance', () => {
  assert.equal(stopFor(20), 3.5);
  assert.equal(stopFor(2000), 5);
});

test('the nearest point on the screen within the radius is the one picked', () => {
  const pts = [{ x: 10, y: 10 }, null, { x: 14, y: 10 }, { x: 40, y: 40 }];
  assert.equal(nearestOnScreen(pts.length, (k) => pts[k], 13, 10, 9), 2);
  assert.equal(nearestOnScreen(pts.length, (k) => pts[k], 25, 25, 9), -1);
});
