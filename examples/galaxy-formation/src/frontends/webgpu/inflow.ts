// Gas below the simulation's spatial resolution. One ray per dither block.
export const inflowCode = /* wgsl */ `
  @group(1) @binding(1) var clouds: texture_3d<f32>;
  @group(1) @binding(2) var repeating: sampler;

  // Advect two scales of turbulence along spirals. The inner flow favors
  // faster knots. Compress the range of orbital periods into viewing seconds.
  fn streams(turn: f32, lane: f32, height: f32, hot: f32, mip: f32) -> f32 {
    let t = frame.viewTime;
    let broad = vec3f(turn + 0.21 * lane - 0.032 * t, 0.32 * lane + 0.018 * t, height * 0.095);
    let fine = vec3f(turn + 0.42 * lane - 0.082 * t, 0.83 * lane + 0.09 * t, height * 0.16);
    let a = textureSampleLevel(clouds, repeating, broad, mip).r;
    let b = textureSampleLevel(clouds, repeating, fine, mip + 0.6).r;
    return sqrt(64.0 * mix(a, b, 0.18 + 0.58 * hot));
  }

  // Wisps rise on both faces of the disk and shear as they turn. Height above
  // the curved surface is measured as a fraction of the local radius.
  fn corona(turn: f32, lane: f32, height: f32, mip: f32) -> f32 {
    let t = frame.viewTime;
    let rise = abs(height);
    let curl = 0.08 * sin(12.56637 * turn + 2.0 * lane - 0.42 * t);
    let at = vec3f(2.0 * turn + 0.37 * lane + 0.45 * rise - 0.06 * t,
      0.49 * lane + curl - 0.18 * rise, 0.68 * rise - 0.04 * t + select(0.0, 0.5, height < 0.0));
    let cloud = textureSampleLevel(clouds, repeating, at, mip).r * 64.0;
    return min(8.0, cloud) * smoothstep(0.02, 0.13, rise) * (1.0 - smoothstep(0.23, 0.70, rise));
  }

  @fragment
  fn fragmentMain(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
    let uv = (pixel.xy * 2.0 * frame.pixel - 0.5 * frame.viewport) * vec2f(1.0, -1.0) / frame.scale;
    let ray = normalize(vec3f(uv, -1.0));
    let distance = frame.lensDepth / frame.lensMass;
    // Exaggerate the extent in units of GM / c² and expand as gas arrives.
    let outer = 3e8 * frame.supply;
    let impact = max(length(ray.xy), frame.pixel / frame.scale);
    let closest = impact * distance;
    if (closest >= outer) { return vec4f(0.0); }

    // Measure along the ray from its closest approach, in units of that distance.
    // Work in the galaxy's frame so the camera can pass through the disk plane.
    let dir = (vec4f(ray, 0.0) * frame.view).xyz;
    let mid = (vec4f(vec3f(0.0, 0.0, 1.0) - ray * ray.z, 0.0) * frame.view).xyz / impact;
    let thickness = 0.04 + 0.09 * frame.supply;
    let extent = 0.70 + 0.45 * thickness + 0.21 * sqrt(80.0 / max(closest + 40.0, 80.0));
    let plane = (abs(mid.y) + extent) / max(abs(dir.y) - extent, 0.001);
    let bound = min(2.0 / impact, min(plane, sqrt(outer * outer / (closest * closest) - 1.0)));

    // s = sinh(u) spaces samples in proportion to radius, which is cosh(u).
    // This resolves the core as well as the outer clouds on grazing rays.
    let start = -asinh(min(bound, -ray.z / impact));
    let samples = 56;
    let step = (asinh(bound) - start) / f32(samples);
    let stride = exp(step);
    var q = exp(start + mix(0.15, 0.85, dither(floor(pixel.xy))) * step);
    // Filter detail smaller than a step along the ray or a pixel across it.
    let mip = log2(max(23.0 * step, 90.0 * frame.pixel / (impact * frame.scale)));
    let resolved = smoothstep(20.0, 105.0, distance);
    var light = vec3f(0.0);
    var through = 1.0;
    for (var i = 0; i < samples; i++) {
      let inv = 1.0 / q;
      let along = 0.5 * (q - inv);
      let p = mid + dir * along;
      let radius = 0.5 * (q + inv);
      q *= stride;
      if (abs(p.y) > radius * extent) { continue; }
      let r = radius * closest;
      let lane = log(r);
      let hot = 1.0 - smoothstep(6.0, 22.0, lane);
      let angle = atan2(p.x, p.z);
      let turn = angle / 6.283185;
      // Exaggerate the slope of the final turn down into the lensed disk.
      let slope = 0.21 * smoothstep(14.0, 60.0, r) * sqrt(80.0 / (r + 40.0));
      let warp = 0.45 * thickness * sin(angle + lane - 0.23 * frame.viewTime);
      let altitude = p.y / radius - slope - warp;
      let height = altitude / thickness;
      let ridge = plunge(angle, lane);
      // Outside the dense layer only the corona needs a texture sample.
      var gas = 0.0;
      if (abs(height) < 3.5 && r > 14.0 && resolved > 0.0) {
        gas = streams(turn, lane, height, hot, mip) * sqrt(ridge);
      }
      // Fade gas at the eye so flying through a bright knot leaves the well visible.
      let envelope = smoothstep(6.0, 15.0, r) * (1.0 - smoothstep(0.18, 1.0, r / outer))
        * (1.0 - smoothstep(0.45, 1.4, radius * impact)) * smoothstep(0.0, 0.55, along * impact - ray.z);
      let core = exp(-0.7 * height * height);
      let disk = (0.08 + gas * gas) * core * smoothstep(14.0, 50.0, r) * resolved / thickness;
      let haze = 1.25 * corona(turn, lane, altitude, mip) * (0.6 + 0.4 * ridge);
      let depth = (0.065 + 0.39 * frame.supply) * (disk + haze) * envelope * step;
      let alpha = 1.0 - exp(-depth);
      // Cooler surface clouds absorb the light of hot knots behind them.
      let color = mix(vec3f(0.47, 0.095, 0.12), vec3f(1.0, 0.51, 0.16), hot);
      let bright = mix(color, vec3f(1.25, 1.03, 0.62), (0.34 + 0.38 * hot) * smoothstep(1.3, 3.2, gas));
      let emission = bright * (0.32 + core) * (0.4 + 0.62 * smoothstep(0.5, 2.1, gas));
      let veil = mix(vec3f(0.32, 0.40, 0.76), vec3f(1.0, 0.61, 0.42), exp(-6.0 * abs(altitude)));
      light += through * alpha * mix(emission, veil, haze / max(disk + haze, 1e-6));
      through *= 1.0 - alpha;
    }
    return vec4f(light, 1.0 - through);
  }
`;
