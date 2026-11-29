// Ink outlines for the world: depth and normal discontinuities, drawn on the
// nearer side only so lines hug silhouettes instead of haloing behind them.
// Line color is the local color darkened and cooled, so ink reads as painted.

@group(0) @binding(0) var colT: texture_2d<f32>;
@group(0) @binding(1) var nrmT: texture_2d<f32>;

struct VO { @builtin(position) pos: vec4f };

@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VO;
  o.pos = vec4f(p[i], 0.0, 1.0);
  return o;
}

@fragment fn fs(in: VO) -> @location(0) vec4f {
  let dims = vec2i(textureDimensions(colT));
  let px = vec2i(in.pos.xy);
  let c = textureLoad(colT, px, 0);
  let n = textureLoad(nrmT, px, 0);
  let d = c.a;

  var edge = 0.0;
  var offs = array<vec2i, 4>(vec2i(1, 0), vec2i(-1, 0), vec2i(0, 1), vec2i(0, -1));
  for (var i = 0; i < 4; i++) {
    let q = clamp(px + offs[i], vec2i(0), dims - 1);
    let cq = textureLoad(colT, q, 0);
    let nq = textureLoad(nrmT, q, 0);
    // silhouette: neighbor is meaningfully farther away
    let rel = (cq.a - d) / max(d, 1.0);
    edge = max(edge, smoothstep(0.035, 0.07, rel));
    // material boundary (cloud over land, tree over grass, roof over wall)
    if (abs(nq.w - n.w) > 0.5 && cq.a >= d) { edge = max(edge, 0.85); }
    // crease
    if (abs(cq.a - d) < d * 0.05) {
      edge = max(edge, smoothstep(0.45, 0.7, 1.0 - dot(n.xyz, nq.xyz)) * 0.7);
    }
  }
  // water foam and fields don't need ink between themselves and the shore
  if (n.w == 1.0) { edge *= 0.4; }
  let ink = c.rgb * vec3f(0.30, 0.32, 0.44);
  var col = mix(c.rgb, ink, edge);

  // gentle grade: lift saturation a touch, warm the highlights
  let l = dot(col, vec3f(0.299, 0.587, 0.114));
  col = mix(vec3f(l), col, 1.12);
  col *= vec3f(1.02, 1.0, 0.97);
  return vec4f(col, 1.0);
}
