/**
 * smallbodies.js — the asteroids and comets SPHEREx has seen, for the
 * flight's Solar System (tools/build-fly-smallbodies.mjs builds the list).
 *
 * Each body is drawn where it was on the day of its SPHEREx visit, not on
 * one common day: the dots are not a snapshot, and the legend says so. The
 * rarer kinds are drawn larger, so that a handful of comets is not lost
 * among a thousand asteroids.
 */

/** The kinds, warm to cold in no order: their colour and their dot's size against the commonest. */
export const KINDS = {
  asteroid: { ink: [0.45, 0.78, 0.9], size: 1 },
  trojan: { ink: [0.42, 0.56, 1], size: 1 },
  nea: { ink: [0.6, 1, 0.95], size: 1.5 },
  centaur: { ink: [0.72, 0.58, 1], size: 1.5 },
  tno: { ink: [0.95, 0.78, 0.55], size: 1.5 },
  comet: { ink: [0.9, 1, 1], size: 1.5 },
};
/** The commonest bodies' dots, CSS pixels. */
export const BODY_PX = 3.6;
/**
 * How bright a dot is drawn: short of full, so that core and halo added
 * together keep the kind's hue instead of running to white.
 */
const BODY_GLOW = 0.62;

const AU_PC = 1 / 206264.806;

/**
 * The list as the renderer and the cards take it: `pos` three numbers a
 * body (parsecs from the Sun, ICRS), `col` four (colour and brightness),
 * `size` one, and `rows` the list's own rows, by its column names.
 */
export function readBodies({ columns, rows }) {
  const at = Object.fromEntries(columns.map((c, j) => [c, j]));
  const list = rows.map((r) => Object.fromEntries(columns.map((c) => [c, r[at[c]]])));
  const count = list.length;
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 4);
  const size = new Float32Array(count);
  list.forEach((b, k) => {
    pos.set([b.x * AU_PC, b.y * AU_PC, b.z * AU_PC], k * 3);
    const kind = KINDS[b.kind] ?? KINDS.asteroid;
    col.set([...kind.ink, BODY_GLOW], k * 4);
    size[k] = kind.size;
  });
  return { count, pos, col, size, rows: list };
}

const smooth = (a, b, x) => {
  const k = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

/**
 * How strongly the bodies are drawn: out from the Sun to 250 au fully, gone
 * by 1,240 au, where the planets' system is a speck; and not from beside the
 * Earth, whose sky they would strew with dots of other days.
 */
export function bodiesGain(rangeAu, fromEarthAu) {
  return (1 - smooth(250, 1240, rangeAu)) * smooth(0.02, 0.2, fromEarthAu);
}

/** How far from a body the camera stops, au: the larger of 0.35 au and 22 % of its distance from the Sun. */
export const stopForBody = (sunAu) => Math.max(0.35, 0.22 * sunAu);

/** A Modified Julian Date as a Date. */
export const dateOfMjd = (mjd) => new Date((mjd - 40587) * 86400000);
