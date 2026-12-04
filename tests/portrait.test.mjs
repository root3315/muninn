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

test('the Milky Way model puts the centre 8.2 kpc toward Sgr A* and the Sun on its disc', async () => {
  const { galacticFrame, milkyWay, R0_PC } = await import('../public/js/fly/galaxy.js');
  const dir = (ra, dec) => {
    const r = (d) => (d * Math.PI) / 180;
    return [Math.cos(r(dec)) * Math.cos(r(ra)), Math.cos(r(dec)) * Math.sin(r(ra)), Math.sin(r(dec))];
  };
  const frame = galacticFrame(dir(266.405, -28.936), dir(192.8595, 27.1283));
  assert.ok(Math.abs(Math.hypot(...frame.centre) - R0_PC) < 1e-6);
  const { pos } = milkyWay(frame, 4000);
  // Heights above the plane stay a disc's: almost all within a kiloparsec.
  let thin = 0;
  for (let k = 0; k < 4000; k++) {
    const h = (pos[k * 3] - frame.centre[0]) * frame.pole[0] + (pos[k * 3 + 1] - frame.centre[1]) * frame.pole[1]
      + (pos[k * 3 + 2] - frame.centre[2]) * frame.pole[2];
    if (Math.abs(h) < 1000) thin += 1;
  }
  assert.ok(thin / 4000 > 0.97);
  // The same points every time.
  assert.deepEqual(milkyWay(frame, 50).pos, milkyWay(frame, 50).pos);
});
