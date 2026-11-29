// The world below: one heightfield (terrain + tree canopies + cottages) and one
// cloud-top heightfield, both raymarched from a tilted perspective camera. Every
// biome is a function of world z, so the level is just "how far have we flown".
//
// Outputs: color (rgb, a = ray distance) and normal (xyz, w = material id) for
// the ink-outline pass in edges.wgsl.

struct W {
  camPos:   vec4f, // xyz, time
  camFwd:   vec4f, // xyz, tan(fovY/2)
  camRight: vec4f, // xyz, aspect
  camUp:    vec4f, // xyz, unused
  sun:      vec4f, // xyz toward sun
  res:      vec4f, // w, h, 1/w, 1/h
};
@group(0) @binding(0) var<uniform> U: W;

struct VO { @builtin(position) pos: vec4f, @location(0) ndc: vec2f };

@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VO;
  o.pos = vec4f(p[i], 0.0, 1.0);
  o.ndc = p[i];
  return o;
}

// ─── Noise ────────────────────────────────────────────────────

fn hashu(x: u32) -> u32 {
  var v = x;
  v = v ^ (v >> 16u);
  v = v * 0x7feb352du;
  v = v ^ (v >> 15u);
  v = v * 0x846ca68bu;
  v = v ^ (v >> 16u);
  return v;
}

fn hash2i(c: vec2i) -> f32 {
  let h = hashu(bitcast<u32>(c.x) ^ hashu(bitcast<u32>(c.y) + 0x9e3779b9u));
  return f32(h >> 8u) / 16777216.0;
}

fn hash2s(c: vec2i, s: i32) -> f32 { return hash2i(c + vec2i(s * 7919, s * 104729)); }

fn vnoise(p: vec2f) -> f32 {
  let fl = floor(p);
  let i = vec2i(fl);
  let f = p - fl;
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash2i(i);
  let b = hash2i(i + vec2i(1, 0));
  let c = hash2i(i + vec2i(0, 1));
  let d = hash2i(i + vec2i(1, 1));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

const M2 = mat2x2f(0.8, 0.6, -0.6, 0.8);

fn fbm(p: vec2f, oct: i32) -> f32 {
  var s = 0.0;
  var a = 0.5;
  var n = 0.0;
  var q = p;
  for (var i = 0; i < oct; i++) {
    s += a * vnoise(q);
    n += a;
    q = M2 * q * 2.03 + vec2f(17.1, 9.3);
    a *= 0.5;
  }
  return s / n;
}

// ─── Biomes (all keyed on world z) ────────────────────────────
//   sea → coast ~360 → meadow & village 500–1250 → forest & river 1250–2000
//   → terraced highlands 1950+ → sea of clouds 2300+

// Biome distances below are authored in "stage units"; BZ maps world z onto them
// (the camera flies 22 u/s, the stage was laid out at 16 u/s).
const BZ = 0.7273;

fn landMask(xz: vec2f) -> f32 {
  let wob = (vnoise(vec2f(xz.x * 0.013, 4.7)) - 0.5) * 150.0;
  return smoothstep(300.0, 420.0, xz.y * BZ + wob);
}
fn hiMask(z: f32) -> f32 { return smoothstep(1900.0, 2150.0, z * BZ); }
fn forestMask(z: f32) -> f32 { return smoothstep(1250.0, 1400.0, z * BZ); }
fn villageMask(z: f32) -> f32 { return smoothstep(470.0, 580.0, z * BZ) * (1.0 - smoothstep(1150.0, 1280.0, z * BZ)); }
fn seaCloud(z: f32) -> f32 { return smoothstep(2200.0, 2420.0, z * BZ); }
fn riverX(z: f32) -> f32 { return 26.0 * sin(z * 0.0075) + 11.0 * sin(z * 0.021 + 1.3); }
fn riverMask(z: f32) -> f32 { return smoothstep(1120.0, 1260.0, z * BZ) * (1.0 - smoothstep(1980.0, 2120.0, z * BZ)); }
fn pathX(z: f32) -> f32 { return 18.0 * sin(z * 0.009 + 2.0) + 8.0 * sin(z * 0.023); }

fn terrace(h: f32, s: f32) -> f32 {
  let k = h / s;
  let fl = floor(k);
  return (fl + smoothstep(0.25, 0.75, k - fl)) * s;
}

// ─── Terrain heightfield ──────────────────────────────────────

fn ground(xz: vec2f) -> f32 {
  let land = landMask(xz);
  if (land <= 0.0) { return -6.0 + 2.0 * vnoise(xz * 0.03); }
  let n = fbm(xz * 0.011, 3);
  var h = 1.2 + 12.0 * n * n + 1.4 * vnoise(xz * 0.06);
  let hi = hiMask(xz.y);
  if (hi > 0.0) {
    let r = fbm(xz * 0.008 + vec2f(40.0, 11.0), 3);
    let m = terrace(r * 56.0 - 16.0, 6.0);
    h = mix(h, max(h, m), hi);
  }
  let rm = riverMask(xz.y);
  if (rm > 0.0) {
    let rd = abs(xz.x - riverX(xz.y));
    h = mix(h, -1.6, (1.0 - smoothstep(5.0, 13.0, rd)) * rm);
  }
  return mix(-6.0, h, land);
}

fn treeDensity(xz: vec2f, base: f32) -> f32 {
  if (base < 0.6) { return 0.0; }
  let clump = vnoise(xz * 0.018 + vec2f(3.0, 7.0)) * 0.62 + vnoise(xz * 0.047 + vec2f(1.0, 5.0)) * 0.38;
  var d = smoothstep(0.52, 0.64, clump) * 0.85;
  d = mix(d, 0.92 * smoothstep(0.34, 0.44, clump), forestMask(xz.y));
  d *= 1.0 - 0.45 * hiMask(xz.y);
  // keep the village road clear
  let vm = villageMask(xz.y);
  d *= 1.0 - vm * (1.0 - smoothstep(2.0, 5.0, abs(xz.x - pathX(xz.y))));
  return d;
}

const TREE_CELL = 5.0;

// Canopy top over xz, or -100. Round broadleaf domes, with conifers mixed in up high.
fn treeTop(xz: vec2f, base: f32) -> f32 {
  let cf = floor(xz / TREE_CELL);
  let c = vec2i(cf);
  let dens = treeDensity((cf + 0.5) * TREE_CELL, base);
  if (hash2s(c, 1) > dens) { return -100.0; }
  let j = vec2f(hash2s(c, 2), hash2s(c, 3)) - 0.5;
  let ctr = (cf + 0.5 + j * 0.24) * TREE_CELL;
  let r = TREE_CELL * (0.27 + 0.11 * hash2s(c, 4));
  let d = length(xz - ctr);
  if (d >= r) { return -100.0; }
  let dome = sqrt(r * r - d * d) * 1.1 + r * 0.9;
  let cone = (r - d) * 2.8 + r * 0.3;
  let pine = step(0.55, hiMask(xz.y) * (0.4 + hash2s(c, 5)));
  return base + mix(dome, cone, pine);
}

// Cottage roof/wall top over xz: (height, roof hash) or (-100, 0).
fn houseTop(xz: vec2f) -> vec2f {
  let vm = villageMask(xz.y);
  if (vm <= 0.0) { return vec2f(-100.0, 0.0); }
  let cs = 14.0;
  let cf = floor(xz / cs);
  let c = vec2i(cf);
  if (hash2s(c, 11) > 0.45 * vm) { return vec2f(-100.0, 0.0); }
  let ctr = (cf + 0.5) * cs + (vec2f(hash2s(c, 12), hash2s(c, 13)) - 0.5) * 4.0;
  var q = xz - ctr;
  if (hash2s(c, 14) > 0.5) { q = q.yx; }
  let half = vec2f(2.0, 3.0) * (0.85 + 0.45 * hash2s(c, 15));
  if (abs(q.x) > half.x || abs(q.y) > half.y) { return vec2f(-100.0, 0.0); }
  let gb = ground(ctr);
  if (gb < 0.9 || gb > 11.0) { return vec2f(-100.0, 0.0); }
  let roof = 2.3 * (1.0 - abs(q.x) / half.x);
  return vec2f(gb + 2.4 + roof, hash2s(c, 16));
}

fn field(xz: vec2f) -> f32 {
  let g = ground(xz);
  var h = max(g, 0.0);
  h = max(h, treeTop(xz, g));
  h = max(h, houseTop(xz).x);
  return h;
}

// ─── Clouds ───────────────────────────────────────────────────

fn cloudBase(z: f32) -> f32 { return 62.0 + 4.0 * hiMask(z) - 18.0 * seaCloud(z); }

fn cloudAmount(z: f32) -> f32 {
  return 0.04 + 0.06 * forestMask(z) + 0.12 * hiMask(z) + 0.84 * seaCloud(z);
}

fn cloudS(xz: vec2f) -> f32 {
  let w = xz * 0.015 + vec2f(U.camPos.w * 0.028, 0.0);
  let n = fbm(w, 4);
  let thr = mix(0.74, 0.22, clamp(cloudAmount(xz.y), 0.0, 1.0));
  return clamp((n - thr) / 0.10, 0.0, 1.0);
}

// Rounded bumps with creases between them: cumulus "cauliflower" billows.
fn billow(p: vec2f) -> f32 {
  var s = 0.0;
  var a = 0.6;
  var q = p;
  for (var i = 0; i < 2; i++) {
    let n = vnoise(q) * 2.0 - 1.0;
    s += a * (1.0 - n * n);
    q = M2 * q * 2.1 + vec2f(3.1, 7.7);
    a *= 0.35;
  }
  return s;
}

fn cloudTop(xz: vec2f) -> f32 {
  let base = cloudBase(xz.y);
  let s = cloudS(xz);
  if (s <= 0.0) { return base - 5.0; }
  let b = billow(xz * mix(0.045, 0.026, seaCloud(xz.y)) + vec2f(U.camPos.w * 0.028 * 0.045 / 0.015, 0.0));
  return base - 3.0 + 3.0 * smoothstep(0.0, 0.05, s) + 8.0 * sqrt(s) + 13.0 * b * pow(s, 0.3);
}

// ─── Marching ─────────────────────────────────────────────────

const CLOUD_CEIL = 92.0;
const TERRAIN_CEIL = 46.0;

// Highest the field can reach anywhere in view: meadows top out near 16, mesas near 40.
fn ceilFor(ro: vec3f) -> f32 { return mix(21.0, TERRAIN_CEIL, hiMask(ro.z + 300.0)); }

fn marchClouds(ro: vec3f, rd: vec3f) -> f32 {
  if (rd.y >= -0.01) { return -1.0; }
  var t = max(0.0, (ro.y - CLOUD_CEIL) / -rd.y);
  for (var i = 0; i < 64; i++) {
    let p = ro + rd * t;
    let base = cloudBase(p.z);
    if (p.y < base - 3.5) { return -1.0; }
    let dy = p.y - cloudTop(p.xz);
    if (dy < 0.03) {
      // one secant refinement
      let tb = t - max(dy, 0.0) * 0.5;
      return tb;
    }
    t += max(dy * 0.55, 0.12);
  }
  return -1.0;
}

fn marchTerrain(ro: vec3f, rd: vec3f, tmax: f32) -> f32 {
  if (rd.y >= -0.005) { return -1.0; }
  var t = max(0.0, (ro.y - ceilFor(ro)) / -rd.y);
  var lastT = t;
  var lastD = 1.0;
  for (var i = 0; i < 120; i++) {
    let p = ro + rd * t;
    let d = p.y - field(p.xz);
    if (d < 0.002 * t) {
      // interpolate between the last outside sample and this one
      return mix(lastT, t, clamp(lastD / max(lastD - d, 1e-4), 0.0, 1.0));
    }
    lastT = t;
    lastD = d;
    t += max(d * 0.62, 0.04 + 0.001 * t);
    if (t > tmax) { break; }
  }
  return -1.0;
}

fn sunShadow(p: vec3f) -> f32 {
  let L = U.sun.xyz;
  var t = 0.4;
  var res = 1.0;
  let ceil = ceilFor(U.camPos.xyz);
  for (var i = 0; i < 12; i++) {
    let q = p + L * t;
    if (q.y > ceil) { break; }
    let d = q.y - field(q.xz);
    res = min(res, smoothstep(-0.05, 0.25, d));
    if (res < 0.02) { break; }
    t += max(0.5, d * 0.8);
  }
  return res;
}

fn cloudShadow(p: vec3f) -> f32 {
  let L = U.sun.xyz;
  let y = cloudBase(p.z) + 3.0;
  let q = p.xz + L.xz * ((y - p.y) / L.y);
  return 1.0 - 0.55 * smoothstep(0.0, 0.12, cloudS(q));
}

// ─── Shading ──────────────────────────────────────────────────

// Two-tone cel shading with a cool hue-shifted shadow and a sunlit top band.
fn toon(base: vec3f, ndl: f32, lit: f32) -> vec3f {
  let shade = base * vec3f(0.44, 0.52, 0.80) + vec3f(0.025, 0.045, 0.11);
  let l = smoothstep(0.0, 0.07, ndl) * lit;
  let top = smoothstep(0.62, 0.68, ndl) * lit;
  var c = mix(shade, base, l);
  c = mix(c, base * 1.10 + vec3f(0.05, 0.04, 0.0), top * 0.55);
  return c;
}

const MAT_GROUND = 0.0;
const MAT_WATER = 1.0;
const MAT_TREE = 2.0;
const MAT_HOUSE = 3.0;
const MAT_CLOUD = 4.0;

struct Surf { col: vec3f, n: vec3f, mat: f32 };

fn grassColor(p: vec3f, n: vec3f) -> vec3f {
  // posterized meadow patches
  let k = floor(vnoise(p.xz * 0.045 + vec2f(9.0, 2.0)) * 3.0);
  var g = vec3f(0.48, 0.73, 0.28);
  g = select(g, vec3f(0.62, 0.81, 0.33), k > 1.5);
  g = select(g, vec3f(0.38, 0.63, 0.29), k < 0.5);
  // brush speckle
  g *= 0.94 + 0.12 * vnoise(p.xz * 1.3);

  // patchwork fields with hedgerows around the village
  let vm = villageMask(p.z);
  if (vm > 0.3 && n.y > 0.9) {
    let ca = 0.35;
    let rp = vec2f(cos(ca) * p.x - sin(ca) * p.z, sin(ca) * p.x + cos(ca) * p.z) / vec2f(22.0, 30.0);
    let cell = floor(rp);
    let f = rp - cell;
    let h = hash2i(vec2i(cell) + vec2i(51, 7));
    var fc = g;
    if (h < 0.22) { fc = vec3f(0.93, 0.80, 0.40); }
    else if (h < 0.40) { fc = vec3f(0.70, 0.86, 0.38); }
    else if (h < 0.52) { fc = vec3f(0.74, 0.64, 0.86); }
    else if (h < 0.66) { fc = vec3f(0.40, 0.66, 0.30); }
    // crop rows
    fc *= 0.93 + 0.07 * sin(f.x * 70.0);
    let edge = min(min(f.x, 1.0 - f.x) * 22.0, min(f.y, 1.0 - f.y) * 30.0);
    fc = mix(vec3f(0.22, 0.45, 0.24), fc, smoothstep(0.7, 1.0, edge));
    g = mix(g, fc, smoothstep(0.3, 0.6, vm));
  }
  if (hiMask(p.z) > 0.0) {
    g = mix(g, vec3f(0.56, 0.72, 0.34), hiMask(p.z) * 0.5);
  }
  return g;
}

fn shadeGround(p: vec3f, n: vec3f, g: f32) -> vec3f {
  var base = grassColor(p, n);
  // dirt road through the village
  let vm = villageMask(p.z);
  let pd = abs(p.x - pathX(p.z));
  base = mix(base, vec3f(0.88, 0.75, 0.52), (1.0 - smoothstep(1.3, 1.8, pd)) * step(0.2, vm));
  // beaches and riverbanks
  base = mix(base, vec3f(0.97, 0.89, 0.66), 1.0 - smoothstep(0.7, 1.1, g));
  // rock on steep faces; warm striped cliffs up high
  let hi = hiMask(p.z);
  let steep = 1.0 - smoothstep(0.62, 0.74, n.y);
  var rock = vec3f(0.70, 0.62, 0.56);
  rock = mix(rock, vec3f(0.86, 0.60, 0.44) * (0.9 + 0.1 * sin(p.y * 2.6)), hi);
  base = mix(base, rock, steep);
  return base;
}

fn shadeWater(p: vec3f, g: f32) -> vec3f {
  let t = U.camPos.w;
  let depth = -g;
  var c = vec3f(0.40, 0.82, 0.80);
  c = mix(c, vec3f(0.18, 0.58, 0.76), smoothstep(0.7, 0.9, depth));
  c = mix(c, vec3f(0.11, 0.38, 0.66), smoothstep(2.6, 3.0, depth));

  // wave crests drifting shoreward
  let w = vnoise(vec2f(p.x * 0.07, p.z * 0.22 - t * 0.35));
  let crest = (1.0 - smoothstep(0.0, 0.035, abs(w - 0.5))) * step(0.6, vnoise(p.xz * 0.025 + vec2f(5.0, t * 0.02)));
  c = mix(c, vec3f(0.88, 0.96, 1.0), crest * 0.85);

  // foam lapping the shore
  let fn_ = vnoise(p.xz * 0.35 + vec2f(t * 0.3, 0.0));
  let foamLine = 0.25 + 0.18 * sin(t * 1.6 + fn_ * 6.0);
  c = mix(c, vec3f(0.96, 0.99, 1.0), 1.0 - smoothstep(foamLine - 0.04, foamLine + 0.04, depth));

  // glints
  let gc = vec2i(floor(p.xz * 0.6));
  let gh = hash2i(gc);
  let gl = step(0.988, gh) * step(0.75, sin(t * 5.0 + gh * 300.0));
  c += vec3f(1.0, 0.95, 0.8) * gl * 0.8;
  return c;
}

fn surfTerrain(p: vec3f, t: f32) -> Surf {
  let e = clamp(t * 0.0018, 0.03, 0.3);
  let hx = field(p.xz + vec2f(e, 0.0)) - field(p.xz - vec2f(e, 0.0));
  let hz = field(p.xz + vec2f(0.0, e)) - field(p.xz - vec2f(0.0, e));
  var n = normalize(vec3f(-hx, 2.0 * e, -hz));

  let g = ground(p.xz);
  let tt = treeTop(p.xz, g);
  let ht = houseTop(p.xz);
  var mat = MAT_GROUND;
  if (g < -0.02 && p.y < 0.02 + 0.003 * t) { mat = MAT_WATER; n = vec3f(0.0, 1.0, 0.0); }
  if (tt > -50.0 && p.y > g + 0.3) { mat = MAT_TREE; }
  if (ht.x > -50.0 && abs(p.y - ht.x) < 0.25 + 3.0 * (1.0 - n.y)) { mat = MAT_HOUSE; }

  let L = U.sun.xyz;
  let brush = (vnoise(p.xz * 0.9) - 0.5) * 0.16;
  let ndl = dot(n, L) + brush;
  let deep = mat == MAT_WATER && g < -1.5;
  let lit = select(sunShadow(p + n * 0.05), 1.0, deep) * cloudShadow(p);

  var col: vec3f;
  if (mat == MAT_WATER) {
    col = shadeWater(p, g);
    col = mix(col * vec3f(0.6, 0.72, 0.9), col, lit);
  } else if (mat == MAT_TREE) {
    let pine = hiMask(p.z) > 0.3 && (p.y - g) > 0.0 && n.y < 0.75;
    var leaf = vec3f(0.30, 0.58, 0.22) * (0.92 + 0.16 * hash2i(vec2i(floor(p.xz / TREE_CELL))));
    if (pine) { leaf = vec3f(0.16, 0.42, 0.30); }
    // leafy clumps make the shadow edge scalloped
    let clump = (vnoise(p.xz * 1.6 + p.y) - 0.5) * 0.45;
    col = toon(leaf, ndl + clump, lit);
  } else if (mat == MAT_HOUSE) {
    let isRoof = n.y > 0.35;
    var c = vec3f(0.96, 0.92, 0.82);
    if (isRoof) {
      c = vec3f(0.84, 0.30, 0.22);
      c = select(c, vec3f(0.24, 0.55, 0.62), ht.y > 0.55);
      c = select(c, vec3f(0.92, 0.56, 0.26), ht.y > 0.8);
    } else if (fract(p.x * 0.9 + p.z * 0.9) < 0.2 && fract(p.y * 1.2) < 0.5) {
      c = vec3f(0.30, 0.36, 0.48); // window
    }
    col = toon(c, ndl, lit);
  } else {
    col = toon(shadeGround(p, n, g), ndl, lit);
  }
  return Surf(col, n, mat);
}

fn surfCloud(p: vec3f) -> Surf {
  let e = 0.3;
  let hx = cloudTop(p.xz + vec2f(e, 0.0)) - cloudTop(p.xz - vec2f(e, 0.0));
  let hz = cloudTop(p.xz + vec2f(0.0, e)) - cloudTop(p.xz - vec2f(0.0, e));
  let n = normalize(vec3f(-hx, 2.0 * e, -hz));
  let L = U.sun.xyz;
  let ndl = dot(n, L) + (vnoise(p.xz * 0.15) - 0.5) * 0.08;
  let base = cloudBase(p.z);
  let low = clamp((p.y - base) / 16.0, 0.0, 1.0);
  // Ghibli cumulus: lavender-blue shade, white tops, a cool mid band
  let dark = mix(vec3f(0.50, 0.56, 0.84), vec3f(0.64, 0.70, 0.93), low);
  let mid = vec3f(0.80, 0.85, 0.98);
  let lit = vec3f(0.99, 0.99, 1.0);
  var c = mix(dark, mid, smoothstep(0.12, 0.20, ndl));
  c = mix(c, lit, smoothstep(0.55, 0.62, ndl));
  // warm sunlit rim
  c += vec3f(0.03, 0.015, -0.02) * smoothstep(0.85, 0.92, ndl);
  return Surf(c, n, MAT_CLOUD);
}

fn sky(rd: vec3f) -> vec3f {
  return mix(vec3f(0.78, 0.88, 0.97), vec3f(0.42, 0.66, 0.93), clamp(rd.y * 2.0 + 0.5, 0.0, 1.0));
}

struct FO { @location(0) col: vec4f, @location(1) nrm: vec4f };

@fragment fn fs(in: VO) -> FO {
  let ro = U.camPos.xyz;
  let th = U.camFwd.w;
  let rd = normalize(U.camFwd.xyz + in.ndc.x * th * U.camRight.w * U.camRight.xyz + in.ndc.y * th * U.camUp.xyz);

  var o: FO;
  let tc = marchClouds(ro, rd);
  var s: Surf;
  var t = 0.0;
  if (tc > 0.0) {
    t = tc;
    s = surfCloud(ro + rd * tc);
  } else {
    t = marchTerrain(ro, rd, 400.0);
    if (t < 0.0) {
      o.col = vec4f(sky(rd), 1000.0);
      o.nrm = vec4f(0.0, 1.0, 0.0, 9.0);
      return o;
    }
    s = surfTerrain(ro + rd * t, t);
  }
  // aerial perspective: pale blue haze with distance
  let haze = 1.0 - exp(-max(t - 90.0, 0.0) * 0.006);
  let col = mix(s.col, vec3f(0.74, 0.85, 0.95), haze * 0.55);
  o.col = vec4f(col, t);
  o.nrm = vec4f(s.n, s.mat);
  return o;
}
