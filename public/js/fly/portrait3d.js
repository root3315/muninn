/**
 * portrait3d.js — a body drawn as a small turning globe, on a canvas of its
 * own beside the SPHEREx frame of its place: the arrival stage's right half.
 *
 * Nothing here is an image. Each portrait is worked out per pixel from the
 * few numbers stagecalc.js gives it (kind, temperature, methane depth, a
 * seed): a brown dwarf's belts and storms glowing by its own heat, a star's
 * granulation and spots, an asteroid's lumpy tumbling shape under hard
 * light, a planet's real map where the flight has one, a galaxy's spiral of
 * points. The camera stands 5.2 units from a unit body with a 30° field, so
 * the body fills about 70 % of the square; one key light comes from the
 * upper left, towards the viewer; the body is tilted 0.22 rad on the view
 * axis and its surface turns under the light.
 *
 * Drawn every frame while shown, with nothing allocated per frame.
 */
import { milkyWay } from './galaxy.js';

const QUAD_VS = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const BODY_FS = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform int uKind;
uniform vec3 uBase;
uniform vec3 uRim;
uniform vec3 uGlow;
uniform float uGlowStr;
uniform float uKelvin;
uniform float uMethane;
uniform float uBright;
uniform float uSeed;
uniform mat3 uBody;
uniform bool uHasMap;
uniform sampler2D uMap;
out vec4 outColour;

const vec3 LIGHT = vec3(-0.5492, 0.4494, 0.6990);
const float CAM = 5.2;
const float TAN_HALF = 0.26795;
const float PI = 3.14159265;

float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm(vec3 p, int octaves) {
  float a = 0.5;
  float s = 0.0;
  for (int k = 0; k < 6; k++) {
    if (k >= octaves) break;
    s += a * noise(p);
    p = p * 2.03 + vec3(1.7, 9.2, 3.1);
    a *= 0.5;
  }
  return s / (1.0 - pow(0.5, float(octaves)));
}

// A rock's radius in a direction of its own frame: large lumps, then smaller.
float rockRadius(vec3 q) {
  vec3 s = q + uSeed * 13.0;
  return 0.84 + 0.66 * (fbm(s * 1.1, 3) - 0.5) + 0.16 * (fbm(s * 3.0, 3) - 0.5);
}
float rockDistance(vec3 p) {
  float r = length(p);
  return (r - 0.82 * rockRadius(uBody * (p / max(r, 1e-4)))) * 0.6;
}

vec3 dwarfSurface(vec3 n, vec3 q, vec3 view) {
  float lat = q.y;
  vec3 s = q + uSeed * 31.0;
  float swirl = fbm(vec3(s.x, s.y * 2.0, s.z) * 1.4 + uTime * 0.004, 4);
  float eddy = fbm(vec3(s.x * 5.0, s.y * 15.0, s.z * 5.0) + swirl * 1.6, 4);
  float ph = lat * 11.0 + (swirl - 0.5) * 2.4 + (eddy - 0.5) * 1.1;
  float b = 0.7 * sin(ph) + 0.3 * sin(ph * 2.3);
  float zone = smoothstep(-0.55, 0.55, b);
  vec3 belt = uBase * mix(0.62, 0.40, uMethane) + vec3(-0.015, 0.0, 0.03);
  vec3 bright = uBase * 1.45 + vec3(0.07, 0.06, 0.045);
  vec3 col = mix(belt, bright, zone);
  float streak = fbm(vec3(s.x * 9.0, s.y * 46.0, s.z * 9.0), 3);
  col *= 1.0 + 0.36 * (streak - 0.5);
  float storm = smoothstep(0.66, 0.76, fbm(vec3(s.x * 2.0, s.y * 5.0, s.z * 2.0) + 7.0, 4));
  col += storm * (1.0 - 0.6 * uMethane) * 0.45 * bright;
  col *= 1.0 - 0.35 * smoothstep(0.55, 0.95, abs(lat));
  float c = dot(n, LIGHT);
  float mu = max(dot(n, view), 0.0);
  float day = mix(0.16, 1.25, smoothstep(-0.35, 0.85, c));
  float limb = 0.45 + 0.55 * pow(mu, 0.6);
  // Its own heat: the night side keeps a dim glow of the base colour.
  vec3 heat = uBase * 0.14 * clamp((uKelvin - 300.0) / 1500.0, 0.15, 1.0) * (1.0 - smoothstep(-0.2, 0.4, c));
  vec3 rim = uRim * pow(1.0 - mu, 3.0) * (0.35 + 0.65 * max(c, 0.0)) * 0.9;
  return col * day * limb + heat + rim;
}

vec3 starSurface(vec3 n, vec3 q, vec3 view) {
  vec3 s = q + uSeed * 17.0;
  float gran = fbm(s * 7.0 + vec3(0.0, uTime * 0.03, 0.0), 4);
  float spots = fbm(s * 2.2, 4);
  vec3 col = uBase * (1.0 + 0.5 * (gran - 0.5));
  col *= 1.0 - 0.55 * smoothstep(0.64, 0.74, spots);
  float mu = max(dot(n, view), 0.0);
  col *= min(1.2, 0.45 + 0.75 * pow(mu, 0.6));
  return col + uRim * pow(1.0 - mu, 3.0) * 0.6;
}

vec3 rockSurface(vec3 n, vec3 q) {
  vec3 s = q + uSeed * 23.0;
  // Fine relief: the height field's slope tilts the normal.
  float e = 0.03;
  float h0 = fbm(s * 7.0, 3);
  vec3 g = vec3(fbm((s + vec3(e, 0, 0)) * 7.0, 3), fbm((s + vec3(0, e, 0)) * 7.0, 3), fbm((s + vec3(0, 0, e)) * 7.0, 3)) - h0;
  vec3 gv = transpose(uBody) * g;
  vec3 m = normalize(n - 2.2 * (gv - n * dot(gv, n)));
  float albedo = smoothstep(0.35, 0.65, fbm(s * 2.3, 3));
  vec3 col = mix(vec3(0.30, 0.28, 0.25), vec3(0.58, 0.54, 0.49), albedo);
  col *= 1.0 + 0.4 * (fbm(s * 14.0, 2) - 0.5);
  col *= 1.0 - 0.4 * smoothstep(0.62, 0.7, fbm(s * 6.5, 3));
  return col * (0.03 + 1.05 * max(dot(m, LIGHT), 0.0));
}

vec3 planetSurface(vec3 n, vec3 q, vec3 view) {
  vec3 col;
  if (uHasMap) {
    float lon = atan(q.z, q.x);
    float lat = asin(clamp(q.y, -1.0, 1.0));
    col = pow(texture(uMap, vec2(0.5 - lon / (2.0 * PI), 0.5 - lat / PI)).rgb, vec3(2.2));
  } else {
    // A giant with no map: soft belts of its own colour.
    float ph = q.y * 9.0 + (fbm(q * 2.0 + uSeed * 5.0, 3) - 0.5) * 1.2;
    col = uBase * (0.85 + 0.15 * sin(ph));
  }
  float c = dot(n, LIGHT);
  float mu = max(dot(n, view), 0.0);
  vec3 lit = col * (0.02 + 1.1 * smoothstep(-0.05, 0.6, c) * max(c, 0.0) + 0.25 * smoothstep(-0.1, 0.3, c));
  lit = pow(lit, vec3(1.0 / 2.2));
  return lit + uRim * pow(1.0 - mu, 3.0) * smoothstep(-0.2, 0.4, c) * 0.7;
}

vec3 plainSurface(vec3 n, vec3 q, vec3 view) {
  float mu = max(dot(n, view), 0.0);
  vec3 col = uBase * (0.9 + 0.2 * (fbm(q * 1.5 + uSeed * 9.0, 3) - 0.5));
  return col * (0.55 + 0.45 * mu) + uRim * pow(1.0 - mu, 3.0) * 0.5;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / (0.5 * uRes.y);
  vec3 ro = vec3(0.0, 0.0, CAM);
  vec3 dir = normalize(vec3(uv * TAN_HALF, -1.0));
  // The glow behind, in the body's plane: gone by the square's edge, so the square never shows.
  float tg = -ro.z / dir.z;
  float r = length((ro + dir * tg).xy) / (CAM * TAN_HALF);
  vec3 glow = uGlow * uGlowStr * pow(max(0.0, 1.0 - r), 1.6) * 0.7;
  bool rock = uKind == 2 || uKind == 3;
  float tHit = -1.0;
  if (rock) {
    float t = CAM - 1.2;
    for (int k = 0; k < 40; k++) {
      vec3 p = ro + dir * t;
      float d = rockDistance(p);
      if (d < 0.002) { tHit = t; break; }
      t += d;
      if (t > CAM + 1.2) break;
    }
  } else {
    float b = dot(ro, dir);
    float disc = b * b - (dot(ro, ro) - 1.0);
    if (disc > 0.0) tHit = -b - sqrt(disc);
  }
  float scale = 0.35 + 0.65 * uBright;
  if (tHit < 0.0) {
    float a = clamp(max(glow.r, max(glow.g, glow.b)), 0.0, 1.0);
    outColour = vec4(glow * scale, a);
    return;
  }
  vec3 p = ro + dir * tHit;
  vec3 n;
  if (rock) {
    vec2 e = vec2(0.004, 0.0);
    n = normalize(vec3(rockDistance(p + e.xyy) - rockDistance(p - e.xyy),
                       rockDistance(p + e.yxy) - rockDistance(p - e.yxy),
                       rockDistance(p + e.yyx) - rockDistance(p - e.yyx)));
  } else {
    n = normalize(p);
  }
  vec3 q = uBody * normalize(p);
  vec3 view = -dir;
  vec3 col;
  if (uKind == 0) col = dwarfSurface(n, q, view);
  else if (uKind == 1) col = starSurface(n, q, view);
  else if (rock) col = rockSurface(n, uBody * n);
  else if (uKind == 4) col = planetSurface(n, q, view);
  else col = plainSurface(n, q, view);
  outColour = vec4(col * scale, 1.0);
}`;

/* A galaxy: the Milky Way model's points, small, tilted and turning. */
const GALAXY_VS = `#version 300 es
in vec3 aPos;
in vec3 aCol;
uniform mat3 uTurn;
uniform vec2 uRes;
uniform float uPx;
out vec3 vCol;
void main() {
  vec3 p = uTurn * aPos;
  float z = 5.2 - p.z;
  gl_Position = vec4(p.x / (z * 0.26795) * (uRes.y / uRes.x), p.y / (z * 0.26795), 0.0, 1.0);
  gl_PointSize = uPx;
  vCol = aCol;
}`;

const GALAXY_FS = `#version 300 es
precision mediump float;
in vec3 vCol;
out vec4 outColour;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = max(0.0, 1.0 - d * d);
  vec3 c = vCol * a;
  outColour = vec4(c, max(c.r, max(c.g, c.b)));
}`;

const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const KIND_CODE = { dwarf: 0, star: 1, rock: 2, comet: 3, planet: 4, plain: 6 };
const TILT = 0.22;
/** The galaxy's points: a small copy of the flight's model. */
const GALAXY_POINTS = 26000;
const GALAXY_TILT = 60 * Math.PI / 180;

function compile(gl, vs, fs, attributes = []) {
  const program = gl.createProgram();
  attributes.forEach((name, i) => gl.bindAttribLocation(program, i, name));
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    gl.attachShader(program, sh);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  const u = {};
  const n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const { name } = gl.getActiveUniform(program, i);
    u[name.replace(/^u/, '')] = gl.getUniformLocation(program, name);
  }
  return { program, u };
}

/**
 * The body's frame from the view's: tilted by TILT on the view axis, then
 * turned by `angle` about its own (tilted) vertical; written into `out`, a
 * column-major 3×3 that takes a view direction to the body's.
 */
export function bodyFrame(angle, tilt, out = new Float32Array(9)) {
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  // R = Ry(angle) · Rz(−tilt), view → body, written column-major for GL:
  // out[col * 3 + row].
  out[0] = ca * ct; out[3] = ca * st; out[6] = -sa;
  out[1] = -st; out[4] = ct; out[7] = 0;
  out[2] = sa * ct; out[5] = sa * st; out[8] = ca;
  return out;
}

/**
 * A portrait on `canvas`: show(settings, map) to draw one (settings from
 * stagecalc.js's portraitOf; map an image for a planet's surface, or null),
 * hide() to stop. Returns null without WebGL 2.
 */
export function createPortrait(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, depth: false });
  if (!gl) return null;
  const body = compile(gl, QUAD_VS, BODY_FS);
  const galaxyProg = compile(gl, GALAXY_VS, GALAXY_FS, ['aPos', 'aCol']);
  const emptyVao = gl.createVertexArray();
  const frameM = new Float32Array(9);
  const textures = new Map();
  let galaxy = null;
  let shown = null;
  let map = null;
  let raf = 0;
  let t0 = 0;
  let bright = 0;
  let paused = false;

  /** The galaxy's points, made the first time a galaxy is shown. */
  function galaxyPoints() {
    if (galaxy) return galaxy;
    const { pos, col } = milkyWay({ centre: [0, 0, 0], out: [1, 0, 0], along: [0, 1, 0], pole: [0, 0, 1] }, GALAXY_POINTS, 7);
    for (let i = 0; i < pos.length; i++) pos[i] /= 15000;
    for (let i = 0; i < col.length; i++) col[i] *= 0.55;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    for (const [i, data] of [[0, pos], [1, col]]) {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 0, 0);
    }
    gl.bindVertexArray(null);
    galaxy = { vao, count: pos.length / 3 };
    return galaxy;
  }

  function textureOf(image) {
    if (textures.has(image)) return textures.get(image);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
    // No mipmaps: across the map's seam at ±180° the longitude jumps, and a
    // mipmapped lookup there would pick the smallest level and draw a line.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    textures.set(image, tex);
    return tex;
  }

  function fit() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    return { w, h, dpr };
  }

  function draw(now) {
    if (!shown) return;
    // For those who ask for less motion: one still frame, no turning, no fade.
    const still = reduceMotion();
    const time = still ? 0 : (now - t0) / 1000;
    // Brightness eased toward its value at about five a second.
    bright = still ? 1 : bright + (1 - bright) * Math.min(1, 5 * 0.016);
    const { w, h, dpr } = fit();
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (shown.kind === 'galaxy') {
      const g = galaxyPoints();
      const a = time * shown.spin;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const ct = Math.cos(GALAXY_TILT);
      const st = Math.sin(GALAXY_TILT);
      // Turn about its pole, then tip the pole away from the viewer: column-major.
      frameM[0] = ca; frameM[1] = sa * ct; frameM[2] = sa * st;
      frameM[3] = -sa; frameM[4] = ca * ct; frameM[5] = ca * st;
      frameM[6] = 0; frameM[7] = -st; frameM[8] = ct;
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(galaxyProg.program);
      gl.uniformMatrix3fv(galaxyProg.u.Turn, false, frameM);
      gl.uniform2f(galaxyProg.u.Res, w, h);
      gl.uniform1f(galaxyProg.u.Px, 1.6 * dpr);
      gl.bindVertexArray(g.vao);
      gl.drawArrays(gl.POINTS, 0, g.count);
    } else {
      gl.disable(gl.BLEND);
      gl.useProgram(body.program);
      const u = body.u;
      gl.uniform2f(u.Res, w, h);
      gl.uniform1f(u.Time, time);
      gl.uniform1i(u.Kind, KIND_CODE[shown.kind] ?? 6);
      gl.uniform3fv(u.Base, shown.base);
      gl.uniform3fv(u.Rim, shown.rim);
      gl.uniform3fv(u.Glow, shown.glow);
      gl.uniform1f(u.GlowStr, shown.glowStrength);
      gl.uniform1f(u.Kelvin, shown.kelvin);
      gl.uniform1f(u.Methane, shown.methane);
      gl.uniform1f(u.Bright, bright);
      gl.uniform1f(u.Seed, shown.seed);
      gl.uniformMatrix3fv(u.Body, false, bodyFrame(time * shown.spin + shown.seed * 6.28, TILT, frameM));
      gl.uniform1i(u.HasMap, map ? 1 : 0);
      if (map) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, map);
        gl.uniform1i(u.Map, 0);
      }
      gl.bindVertexArray(emptyVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    raf = still || paused ? 0 : requestAnimationFrame(draw);
  }

  return {
    show(settings, image = null) {
      shown = settings;
      map = image ? textureOf(image) : null;
      bright = 0;
      t0 = performance.now();
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(draw);
    },
    hide() {
      shown = null;
      cancelAnimationFrame(raf);
    },
    /** Stop drawing while the page is out of sight, and go on where it was. */
    pause() {
      paused = true;
      cancelAnimationFrame(raf);
    },
    resume() {
      if (!paused) return;
      paused = false;
      if (shown) raf = requestAnimationFrame(draw);
    },
  };
}
