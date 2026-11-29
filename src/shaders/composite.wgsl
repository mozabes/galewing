// Final composite: outlined world (upsampled), actors over it inside the
// playfield, a painted frame around the playfield, wind streaks, flash and fade.
// Prepended with ygg-engine's FULLSCREEN_VS (vs, VO) and HASH (hash21, vnoise).

struct C {
  res:   vec4f, // w, h, time, flash
  pf:    vec4f, // playfield half-extent in ndc (x, y), fade, wind
};

@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var worldT: texture_2d<f32>;
@group(0) @binding(2) var actorT: texture_2d<f32>;
@group(0) @binding(3) var<uniform> U: C;

@fragment fn fs(in: VO) -> @location(0) vec4f {
  let t = U.res.z;
  let ndc = vec2f(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
  let aspect = U.res.x / U.res.y;
  var col = textureSampleLevel(worldT, samp, in.uv, 0.0).rgb;

  // Wind: long thin streaks sweeping down the screen, like anime speed lines.
  let wp = vec2f(ndc.x * aspect * 9.0, ndc.y * 0.6 + t * 1.6);
  let streak = vnoise(vec2f(wp.x, wp.y)) * vnoise(vec2f(wp.x * 0.5 + 3.0, wp.y * 0.7 - t * 0.3));
  let lane = smoothstep(0.02, 0.0, abs(fract(wp.x) - 0.5) - 0.012);
  col = mix(col, vec3f(1.0), lane * smoothstep(0.42, 0.6, streak) * 0.35 * U.pf.w);

  let pf = U.pf.xy;
  let q = abs(ndc) - pf;
  let outside = max(q.x, q.y);
  let pxN = 2.0 / U.res.y;
  let inside = 1.0 - smoothstep(-pxN, pxN, outside);

  // Actors, premultiplied, clipped to the playfield.
  let a = textureLoad(actorT, vec2i(in.pos.xy), 0);
  col = col * (1.0 - a.a * inside) + a.rgb * inside;

  // Outside the playfield: quieter, papery wash.
  let l = dot(col, vec3f(0.3, 0.59, 0.11));
  let paper = mix(vec3f(l), col, 0.72) * 0.80 + vec3f(0.04, 0.035, 0.03);
  col = mix(paper, col, inside);

  // Painted frame: cream band with an ink line on each side.
  let fx = outside / pxN; // in pixels
  let band = smoothstep(-0.5, 0.5, fx) * (1.0 - smoothstep(4.5, 5.5, fx));
  let inkIn = 1.0 - smoothstep(0.0, 1.5, abs(fx));
  let inkOut = 1.0 - smoothstep(0.0, 1.5, abs(fx - 5.0));
  col = mix(col, vec3f(0.98, 0.93, 0.80), band);
  col = mix(col, vec3f(0.20, 0.17, 0.24), max(inkIn, inkOut) * step(-2.0, fx));

  col += vec3f(1.0, 0.97, 0.9) * U.res.w;

  // vignette and paper grain
  col *= 1.0 - dot(ndc * vec2f(0.5, 0.7), ndc * vec2f(0.5, 0.7)) * 0.35;
  col += (hash21(in.pos.xy + fract(t) * 91.0) - 0.5) * (3.0 / 255.0);
  col = mix(col, vec3f(0.08, 0.07, 0.1), U.pf.z);
  return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
