/**
 * beam.js — a line that stands out against the sky: a pointer's ray and a
 * mark's beam in the depth view.
 *
 * A thin quad turned to the eye, drawn in one pass: a bright core, a soft
 * glow sleeve in the line's colour, and a faint dark rim outside both, so it
 * reads against the Milky Way and a bright field as well as against black.
 * It fades along its length (`near` → `far`), and a pulse can run along it
 * toward its end, so the direction reads at a glance. Its width is a few
 * millimetres plus a constant angle, so it holds its weight at any distance.
 * Premultiplied blending: the light adds, the rim darkens. Four vertices each.
 */
import * as THREE from '../vendor/three.module.js';

const VERTEX = /* glsl */ `
  attribute float t;
  attribute float side;
  uniform vec3 a;
  uniform vec3 b;
  uniform float widthM;
  uniform float widthAng;
  varying float vT;
  varying float vSide;
  void main() {
    vec4 pa = modelViewMatrix * vec4(a, 1.0);
    vec4 pb = modelViewMatrix * vec4(b, 1.0);
    vec4 p = mix(pa, pb, t);
    vec3 along = pb.xyz - pa.xyz;
    vec3 across = cross(normalize(along + vec3(1e-6)), normalize(-p.xyz + vec3(0.0, 0.0, 1e-6)));
    float hw = widthM + widthAng * length(p.xyz);
    p.xyz += normalize(across + vec3(1e-6, 0.0, 0.0)) * side * hw;
    vT = t;
    vSide = side;
    gl_Position = projectionMatrix * p;
  }
`;

const FRAGMENT = /* glsl */ `
  uniform vec3 tint;
  uniform float k;
  uniform float near;
  uniform float far;
  uniform float pulse;
  uniform float time;
  uniform float rim;
  varying float vT;
  varying float vSide;
  void main() {
    float s = abs(vSide);
    float fade = mix(near, far, vT);
    // A pulse a tenth of the length long, running toward the end twice in three seconds.
    float ph = fract(vT * 1.6 - time * 0.55);
    float wave = pulse * smoothstep(0.0, 0.08, ph) * (1.0 - smoothstep(0.08, 0.22, ph));
    float core = 1.0 - smoothstep(0.0, 0.2, s);
    float glow = exp(-s * s * 7.0);
    float ring = smoothstep(0.62, 0.8, s) * (1.0 - smoothstep(0.88, 1.0, s));
    float lit = (glow * 0.55 + core) * fade * k * (1.0 + 1.6 * wave);
    vec3 light = tint * glow * 0.9 + vec3(1.0) * core * 0.75;
    float dark = ring * rim * fade;
    gl_FragColor = vec4(light * lit, clamp(lit * 0.35 + dark, 0.0, 1.0));
  }
`;

/** A beam's quad: t along, side across (its own, so disposing one leaves the rest). */
function quadGeometry() {
  const quad = new THREE.BufferGeometry();
  quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
  quad.setAttribute('t', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 1]), 1));
  quad.setAttribute('side', new THREE.BufferAttribute(new Float32Array([-1, 1, -1, 1]), 1));
  quad.setIndex([0, 2, 1, 1, 2, 3]);
  return quad;
}

/**
 * A beam from `a` to `b` (in its parent's space). `widthM` and `widthAng`
 * (radians, half-widths) set its weight; `near` and `far` its brightness at
 * each end; `pulse` a travelling pulse; `rim` the dark rim's strength.
 */
export function createBeam({ color, k = 1, widthM = 0.002, widthAng = 0.0015, near = 1, far = 0.35, pulse = 0, rim = 0.5, renderOrder = 9 } = {}) {
  const uniforms = {
    a: { value: new THREE.Vector3() }, b: { value: new THREE.Vector3(0, 0, -1) },
    tint: { value: new THREE.Color(color) }, k: { value: k }, near: { value: near }, far: { value: far },
    widthM: { value: widthM }, widthAng: { value: widthAng }, pulse: { value: pulse }, time: { value: 0 }, rim: { value: rim },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    transparent: true, depthWrite: false, premultipliedAlpha: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(quadGeometry(), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = renderOrder;
  return {
    mesh,
    uniforms,
    /** The ends, as arrays or vectors. */
    set(from, to) {
      uniforms.a.value.set(...(from.isVector3 ? from.toArray() : from));
      uniforms.b.value.set(...(to.isVector3 ? to.toArray() : to));
    },
    /** The pulse's clock, in seconds. */
    tick(sec) { uniforms.time.value = sec; },
    dispose() { material.dispose(); mesh.geometry.dispose(); mesh.removeFromParent(); },
  };
}
