// Every ship, bullet, puff of smoke and pickup is one instanced quad.
//  kind <  20 : flat 2D SDF (bullets, smoke, effects) — crisp and readable.
//  kind >= 20 : a 3D SDF model raymarched inside the quad with a slightly
//               tilted orthographic view, cel-shaded, with an ink silhouette.
//
// Instance layout (16 floats), must match Batch in batch.ts:
//   a = (x, y, angle, size)  b = (kind, p0, p1, p2)  c = rgba  d = (rgb2, p3)
// Screen frame: x right, y up, z toward the camera. angle 0 = model +y faces up.

struct A {
  view:  vec4f, // halfW, halfH, world units per pixel, time
  sun:   vec4f, // toward sun in screen frame, w = view tilt
  shake: vec4f,
};
@group(0) @binding(0) var<uniform> U: A;

struct VO {
  @builtin(position) pos: vec4f,
  @location(0) lp: vec2f,
  @location(1) @interpolate(flat) kind: u32,
  @location(2) @interpolate(flat) prm: vec4f,
  @location(3) @interpolate(flat) col: vec4f,
  @location(4) @interpolate(flat) col2: vec3f,
  @location(5) @interpolate(flat) sa: vec2f, // size, angle
};

@vertex fn vs(
  @builtin(vertex_index) vi: u32,
  @location(0) a: vec4f,
  @location(1) b: vec4f,
  @location(2) c: vec4f,
  @location(3) d: vec4f,
) -> VO {
  var corners = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
    vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0),
  );
  let kind = u32(b.x + 0.5);
  let ext = a.w * select(1.0, 1.5, kind >= 20u);
  let lp = corners[vi] * ext;
  let cs = vec2f(cos(a.z), sin(a.z));
  let wp = a.xy + vec2f(lp.x * cs.x - lp.y * cs.y, lp.x * cs.y + lp.y * cs.x) + U.shake.xy;
  var o: VO;
  o.pos = vec4f(wp / U.view.xy, 0.0, 1.0);
  o.lp = lp;
  o.kind = kind;
  o.prm = vec4f(b.y, b.z, b.w, d.w);
  o.col = c;
  o.col2 = d.rgb;
  o.sa = vec2f(a.w, a.z);
  return o;
}

const PI = 3.14159265;

fn rot2(p: vec2f, a: f32) -> vec2f {
  let c = cos(a);
  let s = sin(a);
  return vec2f(c * p.x - s * p.y, s * p.x + c * p.y);
}

fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453); }

fn vnoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), u.x),
             mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), u.x), u.y);
}

fn sdSeg(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let pa = p - a;
  let ba = b - a;
  let h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}

fn sdStar(p0: vec2f, r: f32, n: f32, m: f32) -> f32 {
  let an = PI / n;
  let en = PI / m;
  let acs = vec2f(cos(an), sin(an));
  let ecs = vec2f(cos(en), sin(en));
  let bn = (atan2(p0.x, p0.y) - 2.0 * an * floor(atan2(p0.x, p0.y) / (2.0 * an))) - an;
  var p = length(p0) * vec2f(cos(bn), abs(sin(bn)));
  p -= r * acs;
  p += ecs * clamp(-dot(p, ecs), 0.0, r * acs.y / ecs.y);
  return length(p) * sign(p.x);
}

// ─── 2D ───────────────────────────────────────────────────────

const INK = vec3f(0.18, 0.08, 0.20);

// A bright toon disc with a white core, dark ink rim and a little glow.
fn orb(d: f32, r: f32, c: vec3f, px: f32, inkc: vec3f) -> vec4f {
  let w = max(px * 1.5, r * 0.22);
  let core = 1.0 - smoothstep(-r * 0.48 - px, -r * 0.48 + px, d);
  let body = 1.0 - smoothstep(-px, px, d);
  let inkA = 1.0 - smoothstep(w - px, w + px, d);
  let col = mix(inkc, mix(c, vec3f(1.0, 0.98, 0.95), core), body);
  let halo = exp(-max(d - w, 0.0) / (r * 0.2)) * (1.0 - inkA) * 0.5;
  return vec4f(col * inkA + c * halo, inkA + halo * 0.25);
}

fn shade2D(in: VO) -> vec4f {
  let px = U.view.z;
  let s = in.sa.x;
  let p = in.lp;
  let c = in.col.rgb;
  let alpha = in.col.a;
  switch in.kind {
    case 0u: { // round bullet
      let r = s * 0.6;
      return orb(length(p) - r, r, c, px, INK) * alpha;
    }
    case 1u: { // rice bullet, long axis along heading
      let r = s * 0.42;
      let q = vec2f(p.x * 1.9, p.y * 0.85);
      return orb((length(q) - r) / 1.5, r * 0.7, c, px, INK) * alpha;
    }
    case 2u: { // player wind-blade: a pale leaf with a teal edge
      let q = vec2f(p.x * 5.5, p.y);
      let d = (length(q) - s * 0.9) / 3.5;
      let body = 1.0 - smoothstep(-px, px, d);
      let rim = 1.0 - smoothstep(px * 0.6, px * 2.0, d);
      let col = mix(c * 0.55, mix(c, vec3f(1.0), 0.6 - p.y / s * 0.4), body);
      return vec4f(col, 1.0) * rim * alpha;
    }
    case 3u: { // cartoon smoke / fire puff, dissolving as it ages
      let life = in.prm.x;
      let r = s * 0.8;
      let n = vnoise(p / r * 2.3 + vec2f(in.prm.y * 37.0, 0.0));
      let d = length(p) - r * (1.0 - 0.18 * (n - 0.5));
      let w = max(px * 1.4, r * 0.08);
      let sun2 = normalize(U.sun.xy + vec2f(1e-4));
      let lit = 1.0 - smoothstep(r * 0.78 - px, r * 0.78 + px, length(p - sun2 * r * 0.32));
      let col = mix(in.col2, c, lit);
      let body = 1.0 - smoothstep(-px, px, d);
      let inkA = 1.0 - smoothstep(w - px, w + px, d);
      var outc = mix(in.col2 * 0.42, col, body);
      // holes eat in from the shadow side as it dies
      let gone = step(n + 0.15 * dot(p / r, sun2), life * 1.25 - 0.15);
      return vec4f(outc, 1.0) * inkA * (1.0 - gone) * alpha;
    }
    case 4u: { // spark streak
      let d = sdSeg(p, vec2f(0.0, -s), vec2f(0.0, s)) - s * 0.12;
      let a = 1.0 - smoothstep(-px, px * 1.5, d);
      return vec4f(c, 0.35) * a * alpha;
    }
    case 5u: { // soft drop shadow on the world below
      let q = p / vec2f(max(in.prm.x, 0.01), max(in.prm.y, 0.01));
      let a = (1.0 - smoothstep(0.55, 1.0, length(q))) * alpha;
      return vec4f(vec3f(0.08, 0.10, 0.28) * a, a);
    }
    case 6u: { // gale: a swirling ring of wind strokes
      let r = s * 0.92;
      let ang = atan2(p.y, p.x);
      let d = abs(length(p) - r) - s * 0.05 * in.prm.x;
      let strokes = smoothstep(0.2, 0.8, sin(ang * 14.0 + U.view.w * 6.0 + length(p) * 0.4));
      let a = (1.0 - smoothstep(-px, px * 2.0, d)) * (0.45 + 0.55 * strokes);
      let inner = exp(-max(r - length(p), 0.0) / (s * 0.15)) * 0.25 * step(length(p), r);
      return vec4f(c, 0.8) * (a + inner) * alpha;
    }
    case 7u: { // pickup badge: p0 = 0 power, 1 bomb, 2 seed
      let ty = in.prm.x;
      let px2 = px;
      if (ty > 1.5) {
        let q = rot2(p, 0.7);
        let d = (length(vec2f(q.x * 1.8, q.y)) - s * 0.7) / 1.8;
        return orb(d, s * 0.35, c, px2, vec3f(0.35, 0.2, 0.05)) * alpha;
      }
      let r = s * 0.75;
      let d = length(p) - r;
      var o = orb(d, r, c, px2, INK);
      // white glyph: star for power, swirl ring for bomb
      var g = 0.0;
      if (ty < 0.5) {
        g = 1.0 - smoothstep(-px2, px2, sdStar(rot2(p, U.view.w * 1.5), r * 0.62, 5.0, 2.6));
      } else {
        let ang = atan2(p.y, p.x) + U.view.w * 4.0;
        let ringD = abs(length(p) - r * 0.42) - r * 0.11;
        g = (1.0 - smoothstep(-px2, px2, ringD)) * step(0.0, sin(ang));
        g = max(g, 1.0 - smoothstep(-px2, px2, length(p) - r * 0.16));
      }
      o = vec4f(mix(o.rgb, vec3f(1.0) * o.a, g * step(d, 0.0)), o.a);
      return o * alpha;
    }
    case 8u: { // hitbox
      let d = length(p) - s * 0.55;
      let ring = 1.0 - smoothstep(px * 1.2, px * 2.6, abs(d));
      let core = 1.0 - smoothstep(-px, px, d + s * 0.1);
      let col = mix(vec3f(0.95, 0.25, 0.35), vec3f(1.0), core);
      let a = max(ring, core) * alpha;
      return vec4f(col * a, a);
    }
    case 9u: { // sparkle
      let d = sdStar(rot2(p, in.prm.x), s, 4.0, 3.4);
      let a = (1.0 - smoothstep(-px, px, d)) * alpha;
      return vec4f(c * a, a * 0.6);
    }
    case 10u: { // soft flash disc
      let a = exp(-dot(p, p) / (s * s * 0.25)) * alpha;
      return vec4f(c * a, a * 0.4);
    }
    default: { return vec4f(0.0); }
  }
}

// ─── 3D SDF kit ───────────────────────────────────────────────

fn sdEllipsoid(p: vec3f, r: vec3f) -> f32 {
  let k0 = length(p / r);
  let k1 = length(p / (r * r));
  return k0 * (k0 - 1.0) / k1;
}
fn sdBox(p: vec3f, b: vec3f, r: f32) -> f32 {
  let q = abs(p) - b + r;
  return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}
fn sdCylZ(p: vec3f, r: f32, h: f32) -> f32 {
  let d = vec2f(length(p.xy) - r, abs(p.z) - h);
  return min(max(d.x, d.y), 0.0) + length(max(d, vec2f(0.0)));
}
fn sdCylY(p: vec3f, r: f32, h: f32) -> f32 { return sdCylZ(vec3f(p.x, p.z, p.y), r, h); }
fn sdCapsule(p: vec3f, a: vec3f, b: vec3f, r: f32) -> f32 {
  let pa = p - a;
  let ba = b - a;
  let h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - r;
}
fn smin(a: f32, b: f32, k: f32) -> f32 {
  let h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
fn U2(a: vec2f, b: vec2f) -> vec2f { return select(a, b, b.x < a.x); }

// Materials: 0 primary, 1 secondary, 2 dark trim, 3 glass, 4 white,
//            5 emissive, 6 metal, 7 eye pupil
// A spinning two-blade propeller lying in the xy plane.
fn prop(p: vec3f, r: f32, spin: f32) -> f32 {
  let q = vec3f(rot2(p.xy, spin), p.z);
  let blade = sdBox(q, vec3f(r, r * 0.11, r * 0.03), r * 0.03);
  let hub = length(p) - r * 0.16;
  return min(blade, hub);
}
fn propY(p: vec3f, r: f32, spin: f32) -> f32 { return prop(vec3f(p.x, p.z, p.y), r, spin); }

fn mPlayer(p: vec3f, t: f32) -> vec2f {
  // fuselage, red nose
  var r = vec2f(sdEllipsoid(p - vec3f(0.0, 0.1, 0.0), vec3f(0.42, 1.95, 0.40)), select(4.0, 1.0, p.y > 1.25));
  r = U2(r, vec2f(sdEllipsoid(p - vec3f(0.0, 0.55, 0.27), vec3f(0.26, 0.62, 0.26)), 3.0));
  // swept gull wings with a slight dihedral
  var q = vec3f(abs(p.x), p.y, p.z);
  let sx = q.x;
  q.y += sx * 0.42 - 0.25;
  q.z -= sx * 0.09;
  let wing = sdBox(q - vec3f(1.6, 0.0, 0.0), vec3f(1.5, 0.40 - sx * 0.05, 0.045), 0.04);
  r = U2(r, vec2f(wing, select(0.0, 1.0, sx > 2.55)));
  // nacelles with glowing exhaust
  let nq = vec3f(abs(p.x) - 1.05, p.y + 0.2, p.z + 0.08);
  r = U2(r, vec2f(sdEllipsoid(nq, vec3f(0.22, 0.75, 0.22)), 2.0));
  r = U2(r, vec2f(length(nq - vec3f(0.0, -0.72, 0.0)) - 0.13, 5.0));
  // tail
  let tq = vec3f(abs(p.x), p.y + 1.65, p.z);
  r = U2(r, vec2f(sdBox(tq - vec3f(0.5, 0.0, 0.0), vec3f(0.62, 0.2, 0.035), 0.03), 0.0));
  r = U2(r, vec2f(sdBox(p - vec3f(0.0, -1.7, 0.32), vec3f(0.035, 0.32, 0.34), 0.03), 1.0));
  // pusher prop
  r = U2(r, vec2f(propY(p - vec3f(0.0, -2.0, 0.0), 0.55, t * 40.0), 6.0));
  return r;
}

fn mPuffer(p: vec3f, t: f32) -> vec2f {
  var r = vec2f(length(p) - 1.0, select(0.0, 1.0, abs(p.y + 0.1) < 0.16));
  // big eye on the front
  let e = p - vec3f(0.0, 0.72, 0.22);
  r = U2(r, vec2f(length(e) - 0.42, 4.0));
  r = U2(r, vec2f(length(p - vec3f(0.0, 1.02, 0.30)) - 0.2, 7.0));
  // twin ear-rotors
  let q = vec3f(abs(p.x) - 0.72, p.y + 0.15, p.z - 0.82);
  r = U2(r, vec2f(sdCylZ(q + vec3f(0.0, 0.0, 0.25), 0.09, 0.25), 2.0));
  r = U2(r, vec2f(prop(q, 0.62, t * 30.0 * sign(p.x + 1e-4)), 6.0));
  // little tail fin
  r = U2(r, vec2f(sdBox(p - vec3f(0.0, -1.0, 0.2), vec3f(0.05, 0.3, 0.3), 0.04), 1.0));
  return r;
}

fn mKite(p: vec3f, t: f32) -> vec2f {
  var q = vec3f(abs(p.x), p.y, p.z);
  // chevron flying wing
  let wq = vec3f(rot2(q.xy - vec2f(0.85, -0.25), 0.62), q.z);
  var r = vec2f(sdBox(wq, vec3f(1.25, 0.36, 0.07), 0.06), select(0.0, 1.0, abs(wq.y) < 0.1));
  r = U2(r, vec2f(sdEllipsoid(p - vec3f(0.0, 0.2, 0.0), vec3f(0.36, 1.35, 0.32)), 0.0));
  r = U2(r, vec2f(length(p - vec3f(0.0, 1.2, 0.12)) - 0.16, 5.0));
  r = U2(r, vec2f(sdBox(q - vec3f(1.55, -1.2, 0.25), vec3f(0.04, 0.3, 0.28), 0.03), 2.0));
  return r;
}

fn mGunship(p: vec3f, t: f32) -> vec2f {
  // striped envelope
  let stripe = select(0.0, 1.0, fract(p.y * 0.32 + 0.2) < 0.18);
  var r = vec2f(sdEllipsoid(p, vec3f(2.3, 5.4, 1.9)), stripe);
  // fins
  r = U2(r, vec2f(sdBox(p - vec3f(0.0, -4.6, 1.5), vec3f(0.12, 1.0, 1.0), 0.1), 1.0));
  let q = vec3f(abs(p.x), p.y, p.z);
  r = U2(r, vec2f(sdBox(q - vec3f(2.0, -4.6, 0.0), vec3f(1.0, 0.9, 0.12), 0.1), 1.0));
  // engine pods with props
  let e = q - vec3f(2.75, -0.8, -0.3);
  r = U2(r, vec2f(sdEllipsoid(e, vec3f(0.55, 1.2, 0.55)), 2.0));
  r = U2(r, vec2f(propY(e + vec3f(0.0, 1.35, 0.0), 1.0, t * 25.0), 6.0));
  // top turret
  let tq = p - vec3f(0.0, 1.6, 1.85);
  r = U2(r, vec2f(length(tq) - 0.6, 2.0));
  r = U2(r, vec2f(sdCapsule(tq, vec3f(0.0), vec3f(0.0, 1.1, 0.25), 0.14), 6.0));
  // cabin windows on the nose
  r = U2(r, vec2f(sdEllipsoid(p - vec3f(0.0, 4.3, 0.6), vec3f(0.9, 0.7, 0.6)), 3.0));
  return r;
}

fn mBeetle(p: vec3f, t: f32) -> vec2f {
  let q = vec3f(abs(p.x), p.y, p.z);
  // split shell
  var shell = sdEllipsoid(p, vec3f(1.75, 2.0, 1.2));
  shell = max(shell, -sdBox(p, vec3f(0.06, 3.0, 3.0), 0.0));
  var r = vec2f(shell, select(0.0, 1.0, p.y < -0.9));
  r = U2(r, vec2f(sdEllipsoid(p - vec3f(0.0, 0.1, -0.1), vec3f(1.4, 1.7, 0.9)), 2.0));
  // horn and eyes
  r = U2(r, vec2f(sdCapsule(p, vec3f(0.0, 1.6, 0.4), vec3f(0.0, 2.6, 0.9), 0.2), 6.0));
  r = U2(r, vec2f(length(q - vec3f(0.5, 1.75, 0.35)) - 0.22, 5.0));
  // four rotors
  let rq = vec3f(q.x - 1.9, abs(p.y) - 1.4, p.z - 0.5);
  r = U2(r, vec2f(prop(rq, 0.8, t * 28.0), 6.0));
  r = U2(r, vec2f(sdCapsule(q, vec3f(1.2, 0.0, 0.3), vec3f(1.9, 1.4, 0.5), 0.1), 2.0));
  return r;
}

// The Ark: a great white sky-ship. Nose is +y. p3 = core open 0..1.
fn mBoss(p: vec3f, t: f32, open: f32) -> vec2f {
  let q = vec3f(abs(p.x), p.y, p.z);
  // hull with plating seams
  let seam = select(4.0, 0.0, fract(p.y * 0.25) < 0.06);
  var r = vec2f(sdEllipsoid(p - vec3f(0.0, 0.0, -0.5), vec3f(5.2, 13.0, 3.2)), seam);
  // copper-roofed deckhouses
  r = U2(r, vec2f(sdBox(p - vec3f(0.0, 2.5, 2.4), vec3f(2.4, 5.5, 0.6), 0.4), 1.0));
  r = U2(r, vec2f(sdBox(p - vec3f(0.0, 4.5, 3.4), vec3f(1.3, 1.6, 0.9), 0.3), 4.0));
  r = U2(r, vec2f(sdBox(p - vec3f(0.0, 5.9, 3.6), vec3f(1.1, 0.25, 0.35), 0.1), 3.0));
  // swept wings
  let wq = vec3f(rot2(q.xy - vec2f(8.0, -2.0), -0.35), q.z - 0.2);
  r = U2(r, vec2f(sdBox(wq, vec3f(4.4, 1.9, 0.32), 0.25), select(1.0, 4.0, abs(wq.y) > 1.2)));
  // four engine nacelles with big props
  let n1 = q - vec3f(10.0, -3.0, 0.3);
  r = U2(r, vec2f(sdEllipsoid(n1, vec3f(1.0, 2.2, 1.0)), 2.0));
  r = U2(r, vec2f(propY(n1 + vec3f(0.0, 2.4, 0.0), 2.0, t * 18.0), 6.0));
  let n2 = q - vec3f(6.2, 4.5, 0.2);
  r = U2(r, vec2f(sdEllipsoid(n2, vec3f(0.9, 2.0, 0.9)), 2.0));
  r = U2(r, vec2f(propY(n2 + vec3f(0.0, 2.2, 0.0), 1.7, -t * 20.0), 6.0));
  // tail fins
  r = U2(r, vec2f(sdBox(q - vec3f(2.2, -12.0, 1.2), vec3f(0.18, 1.6, 1.6), 0.15), 1.0));
  // the core: a hatch that slides open over a glowing heart
  let cq = p - vec3f(0.0, -4.0, 2.6);
  r = U2(r, vec2f(length(cq) - 1.7, 5.0));
  let hatch = sdBox(vec3f(abs(cq.x) - 1.0 - open * 1.3, cq.y, cq.z - 0.9), vec3f(1.0, 2.0, 0.3), 0.2);
  r = U2(r, vec2f(hatch, 2.0));
  return r;
}

fn mTurret(p: vec3f, t: f32) -> vec2f {
  var r = vec2f(sdCylZ(p - vec3f(0.0, 0.0, -0.3), 1.05, 0.3), 2.0);
  r = U2(r, vec2f(sdEllipsoid(p - vec3f(0.0, -0.1, 0.1), vec3f(0.85, 0.95, 0.75)), 0.0));
  let q = vec3f(abs(p.x) - 0.3, p.y, p.z - 0.3);
  r = U2(r, vec2f(sdCapsule(q, vec3f(0.0, 0.3, 0.0), vec3f(0.0, 1.7, 0.0), 0.15), 6.0));
  r = U2(r, vec2f(length(p - vec3f(0.0, 0.35, 0.65)) - 0.22, 5.0));
  return r;
}

fn model(k: u32, p: vec3f, t: f32, p3: f32) -> vec2f {
  switch k {
    case 20u: { return mPlayer(p, t); }
    case 21u: { return mPuffer(p, t); }
    case 22u: { return mKite(p, t); }
    case 23u: { return mGunship(p, t); }
    case 24u: { return mBeetle(p, t); }
    case 25u: { return mBoss(p, t, p3); }
    case 26u: { return mTurret(p, t); }
    default: { return vec2f(length(p) - 1.0, 0.0); }
  }
}

fn matColor(m: f32, c1: vec3f, c2: vec3f) -> vec3f {
  switch u32(m + 0.5) {
    case 0u: { return c1; }
    case 1u: { return c2; }
    case 2u: { return vec3f(0.27, 0.25, 0.33); }
    case 3u: { return vec3f(0.45, 0.82, 0.92); }
    case 4u: { return vec3f(0.96, 0.94, 0.88); }
    case 6u: { return vec3f(0.62, 0.62, 0.68); }
    case 7u: { return vec3f(0.12, 0.1, 0.16); }
    default: { return vec3f(1.0); }
  }
}

// Bounding radius each model was authored at; instance size / this = model scale.
fn baseRadius(k: u32) -> f32 {
  switch k {
    case 20u: { return 2.6; }
    case 21u: { return 1.7; }
    case 22u: { return 2.4; }
    case 23u: { return 6.2; }
    case 24u: { return 3.1; }
    case 25u: { return 16.0; }
    case 26u: { return 2.2; }
    default: { return 1.0; }
  }
}

fn shade3D(in: VO) -> vec4f {
  let sc = in.sa.x / baseRadius(in.kind);
  let R = baseRadius(in.kind);
  let ang = in.sa.y;
  let tilt = U.sun.w;
  let t = U.view.w + in.prm.z;
  // view ray and sun in the model frame (undo the quad rotation, then the bank)
  let vl = rot2(vec2f(0.0, tilt), -ang);
  var rd = normalize(vec3f(vl, -1.0));
  let sl = rot2(U.sun.xy, -ang);
  var L = vec3f(sl, U.sun.z);
  let bank = in.prm.x;
  let cb = cos(bank);
  let sb = sin(bank);
  // rotate about model y: x' = x cos - z sin, z' = x sin + z cos
  rd = vec3f(rd.x * cb - rd.z * sb, rd.y, rd.x * sb + rd.z * cb);
  L = vec3f(L.x * cb - L.z * sb, L.y, L.x * sb + L.z * cb);
  var P0 = vec3f(in.lp / sc, 0.0);
  P0 = vec3f(P0.x * cb - P0.z * sb, P0.y, P0.x * sb + P0.z * cb);

  // Start the ray where it enters the bounding sphere, skip it if it never does.
  let b = dot(P0, rd);
  let cc = dot(P0, P0) - R * R * 1.05;
  let disc = b * b - cc;
  if (disc < 0.0) { discard; }
  let sq = sqrt(disc);
  var tt = -b - sq;
  let tmax = -b + sq;

  let px = U.view.z / sc;
  let w = px * 1.6;
  var minD = 1e9;
  var hit = false;
  var m = 0.0;
  var pos = P0;
  for (var i = 0; i < 72; i++) {
    pos = P0 + rd * tt;
    let r = model(in.kind, pos, t, in.prm.w);
    minD = min(minD, r.x);
    if (r.x < 0.0015 * R) { hit = true; m = r.y; break; }
    tt += r.x * 0.9;
    if (tt > tmax) { break; }
  }
  let c1 = in.col.rgb;
  let c2 = in.col2;
  if (!hit) {
    if (minD > w) { discard; }
    let a = (1.0 - smoothstep(w * 0.5, w, minD)) * in.col.a;
    return vec4f(c1 * 0.22 * a, a);
  }
  let e = vec2f(0.004 * R, -0.004 * R);
  let n = normalize(
    e.xyy * model(in.kind, pos + e.xyy, t, in.prm.w).x +
    e.yyx * model(in.kind, pos + e.yyx, t, in.prm.w).x +
    e.yxy * model(in.kind, pos + e.yxy, t, in.prm.w).x +
    e.xxx * model(in.kind, pos + e.xxx, t, in.prm.w).x);

  var col: vec3f;
  if (m > 4.5 && m < 5.5) {
    // emissive: eyes, exhaust, the boss's heart
    let pulse = 0.85 + 0.15 * sin(t * 9.0);
    col = mix(vec3f(1.0, 0.55, 0.25), vec3f(1.0, 0.95, 0.7), smoothstep(0.3, 0.9, n.z)) * pulse;
  } else {
    let base = matColor(m, c1, c2);
    let ndl = dot(n, L);
    let lit = smoothstep(0.0, 0.08, ndl);
    let shade = base * vec3f(0.46, 0.52, 0.80) + vec3f(0.03, 0.04, 0.10);
    col = mix(shade, base, lit);
    // crisp specular blob
    let h = normalize(L - rd);
    let sp = pow(max(dot(n, h), 0.0), select(28.0, 60.0, m > 2.5 && m < 3.5));
    col += vec3f(1.0, 0.98, 0.9) * smoothstep(0.45, 0.55, sp) * 0.55 * lit;
    // warm rim on the sun side
    let fr = 1.0 - max(dot(n, -rd), 0.0);
    col += vec3f(1.0, 0.85, 0.6) * smoothstep(0.62, 0.75, fr) * 0.22 * smoothstep(-0.2, 0.3, ndl);
    // inner ink where the surface turns away hard
    col = mix(col, col * 0.35, smoothstep(0.9, 0.97, fr) * 0.8);
  }
  col = mix(col, vec3f(1.0, 0.97, 0.92), in.prm.y);
  return vec4f(col, 1.0) * in.col.a;
}

@fragment fn fs(in: VO) -> @location(0) vec4f {
  if (in.kind < 20u) { return shade2D(in); }
  return shade3D(in);
}
