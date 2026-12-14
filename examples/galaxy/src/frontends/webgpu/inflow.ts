export const inflowCode = /* wgsl */ `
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

  // Extrapolate the measured angular distribution inward from the sampling shell.
  // The pitch, fine structure and colors below the kernel scale are illustrative.
  fn feedingGas(p: vec3f, angle: f32, lane: f32, reach: f32, mip: f32) -> vec4f {
    let depth = -log(reach);
    // Blend the measured twist into the inner disk's pitch. A change in the
    // outer flow then only turns the inner knots by a fraction of an orbit.
    let twist = 1.0 - exp(-depth);
    let azimuth = angle - 1.45 * (frame.spin.y * twist + 0.86 * (depth - twist));
    let a = vec2f(cos(azimuth), sin(azimuth));
    let b = vec2f(a.x * a.x - a.y * a.y, 2.0 * a.x * a.y);
    let contrast = dot(frame.pattern, vec4f(a, b));
    let arms = exp2(clamp(5.6 * contrast, -4.0, 2.65));
    // Warp the outer gas toward its measured plane and join the disk in the inner parsec.
    let tilt = smoothstep(0.0, 0.38, reach) * dot(frame.spin.xz, p.xz);
    let height = p.y + frame.spin.y * tilt + 0.055 * sin(azimuth * 2.0 + lane);
    let width = 0.064 + 0.085 * (1.0 - abs(frame.spin.y)) + 0.04 * reach;
    let z = height / width;
    if (abs(z) > 3.5) { return vec4f(0.0); }
    let core = exp(-z * z);
    // A knot drifts to smaller log radius along its winding stream.
    let t = lane + frame.phase;
    let at = vec3f(2.0 * azimuth / 6.283185, 0.45 * t, 0.055 * z);
    let gas = textureSampleLevel(clouds, repeating, at, mip - 0.8).rg;
    let knots = min(5.0, sqrt(64.0 * gas.r));
    let fine = textureSampleLevel(clouds, repeating, 3.0 * at + 0.25, mip + 0.5).rg;
    let folds = fine.g + 0.2 * sqrt(64.0 * fine.r);
    let veil = (0.1 + gas.g) * exp(-0.23 * z * z);
    let stream = core * arms * (0.02 + knots + 1.18 * gas.g) * (0.12 + 1.8 * folds);
    let heat = smoothstep(0.75, 5.6, depth);
    let tint = mix(vec3f(0.29, 0.49, 0.76), vec3f(0.93, 0.39, 0.27), heat);
    let glow = mix(tint, vec3f(1.0, 0.77, 0.59), 0.75 * smoothstep(1.6, 7.0, stream));
    return vec4f(glow, (0.13 * stream + 0.025 * veil) * frame.flux * frame.supply / width);
  }

  fn inflowLight(pixel: vec2f, block: vec2f) -> vec4f {
    let distance = frame.lensDepth / frame.lensMass;
    let ray = lensRay(pixel, distance);
    let threshold = dither(block);
    let hit = accretionDisk(ray, distance, threshold);
    if (frame.supply <= 0.0) { return hit.color; }
    // Exaggerate the extent in units of GM / c² and expand as gas arrives.
    let diskEdge = 3e8 * frame.supply;
    let reach = frame.radius / frame.lensMass;
    let feeding = frame.flux > 0.001 && reach > diskEdge && distance > 0.1 * diskEdge;
    let outer = select(diskEdge, reach, feeding);
    let impact = max(length(ray.side), frame.pixel / frame.scale);
    let closest = impact * distance;
    if (closest >= outer) { return hit.color; }

    // Measure along the ray from its closest approach, in units of that distance.
    // Work in the galaxy's frame so the camera can pass through the disk plane.
    let dir = (vec4f(ray.direction, 0.0) * frame.view).xyz;
    let mid = (vec4f(ray.direction * ray.along - ray.hole, 0.0) * frame.view).xyz / impact;
    let thickness = 0.04 + 0.09 * frame.supply;
    let extent = select(0.70 + 0.45 * thickness + 0.21 * sqrt(80.0 / max(closest + 40.0, 80.0)), 1.0, feeding);
    let plane = (abs(mid.y) + extent) / max(abs(dir.y) - extent, 0.001);
    let bound = min(2.0 / impact, min(plane, sqrt(outer * outer / (closest * closest) - 1.0)));

    // Space samples along a sinh curve. Keep its scale at least as large
    // as the inner stream radius so rays near the axis still sample the foreground.
    let span = max(1.0, 14.0 / closest);
    let start = -asinh(min(bound, ray.along / impact) / span);
    let samples = 56;
    let step = (asinh(bound / span) - start) / f32(samples);
    let stride = exp(step);
    var q = exp(start + mix(0.15, 0.85, threshold) * step);
    let footprint = 90.0 * frame.pixel / (impact * frame.scale);
    let resolved = smoothstep(20.0, 105.0, distance);
    var light = vec3f(0.0);
    var through = 1.0;
    for (var i = 0; i < samples; i++) {
      let inv = 1.0 / q;
      let along = 0.5 * span * (q - inv);
      if (along * closest >= hit.depth) { break; }
      let p = mid + dir * along;
      let radius = sqrt(1.0 + along * along);
      // The step spans cosh(u) times the scale. Measure it in local radii.
      let width = step * 0.5 * span * (q + inv) / radius;
      q *= stride;
      if (abs(p.y) > radius * extent) { continue; }
      let r = radius * closest;
      let visible = (1.0 - smoothstep(0.45, 1.4, radius * impact)) * smoothstep(0.0, 0.55, along * impact + ray.along);
      if (visible <= 0.0) { continue; }
      let mip = log2(max(23.0 * width, footprint / radius));
      let lane = log(r);
      let angle = atan2(p.x, p.z);
      if (feeding && r > 0.18 * diskEdge) {
        let gas = feedingGas(p / radius, angle, lane, r / reach, mip);
        let taper = smoothstep(0.18, 0.85, r / diskEdge) * (1.0 - smoothstep(0.35, 1.0, r / reach));
        let alpha = 1.0 - exp(-gas.a * taper * visible * width);
        light += through * alpha * gas.rgb;
        through *= 1.0 - alpha;
      }
      if (r >= diskEdge) { continue; }
      let hot = 1.0 - smoothstep(6.0, 22.0, lane);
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
      let envelope = smoothstep(6.0, 15.0, r) * (1.0 - smoothstep(0.18, 1.0, r / diskEdge)) * visible;
      let core = exp(-0.7 * height * height);
      let disk = (0.08 + gas * gas) * core * smoothstep(14.0, 50.0, r) * resolved / thickness;
      let haze = 1.25 * corona(turn, lane, altitude, mip) * (0.6 + 0.4 * ridge);
      // Thin the hot inner haze so the bright ring can show through it.
      let opacity = (0.065 + 0.39 * frame.supply) * (1.0 - 0.45 * hot);
      let depth = opacity * (disk + haze) * envelope * width;
      let alpha = 1.0 - exp(-depth);
      // Cooler surface clouds absorb the light of hot knots behind them.
      let color = mix(vec3f(0.47, 0.095, 0.12), vec3f(1.0, 0.51, 0.16), hot);
      let bright = mix(color, vec3f(1.25, 1.03, 0.62), (0.34 + 0.38 * hot) * smoothstep(1.3, 3.2, gas));
      let emission = bright * (0.32 + core) * (0.4 + 0.62 * smoothstep(0.5, 2.1, gas));
      let veil = mix(vec3f(0.32, 0.40, 0.76), vec3f(1.0, 0.61, 0.42), exp(-6.0 * abs(altitude)));
      light += through * alpha * mix(emission, veil, haze / max(disk + haze, 1e-6));
      through *= 1.0 - alpha;
    }
    // Only gas between the eye and the hit can light or obscure the disk.
    let gas = smoothstep(9.0, 28.0, distance) * vec4f(light, 1.0 - through);
    return gas + (1.0 - gas.a) * hit.color;
  }
`;
