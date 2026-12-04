import test from 'node:test';
import assert from 'node:assert/strict';

import { referencesFor, layout, R_JUPITER, R_EARTH } from '../public/js/fly/portrait.js';
import { kelvinColour, starColour } from '../public/js/starcolour.js';

test('a star is drawn beside the Sun, a red dwarf beside the Sun and Jupiter, a brown dwarf beside Jupiter and the Earth', () => {
  assert.deepEqual(referencesFor(1.7).map((r) => r.key), ['sun']);
  assert.deepEqual(referencesFor(0.187).map((r) => r.key), ['sun', 'jupiter']);
  assert.deepEqual(referencesFor(0.1).map((r) => r.key), ['jupiter', 'earth']);
});

test('the discs keep their true ratio, sit on one line and stay inside the canvas', () => {
  const bodies = [{ radius: 1 }, { radius: 0.187 }, { radius: R_JUPITER }];
  const spots = layout(bodies, 240, 120);
  assert.ok(Math.abs(spots[1].r / spots[0].r - 0.187) < 1e-9);
  const bottoms = spots.map((s) => s.y + s.r);
  for (const b of bottoms) assert.ok(Math.abs(b - bottoms[0]) < 1e-9);
  for (const s of spots) {
    assert.ok(s.x - s.r >= 0 && s.x + s.r <= 240);
    assert.ok(s.y - s.r >= 0);
  }
});

test('a body far smaller than the largest is still drawn, as a dot', () => {
  const [, earth] = layout([{ radius: 71 }, { radius: R_EARTH }], 240, 120);
  assert.ok(earth.r > 1);
});

test('a temperature gives the same colour as the colour index that means it', () => {
  // B−V 0.65 is the Sun's colour, about 5770 K by the same formula.
  assert.deepEqual(starColour(0.65), kelvinColour(4600 * (1 / (0.92 * 0.65 + 1.7) + 1 / (0.92 * 0.65 + 0.62))));
  const [r, , b] = kelvinColour(3200);
  assert.ok(r > b, 'a cool star is red');
});
