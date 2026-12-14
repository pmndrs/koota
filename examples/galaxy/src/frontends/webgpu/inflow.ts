export const inflowCode = /* wgsl */ `
  // Wisps rise on both faces of the disk and shear as they turn. Height above
  // the midplane is measured as a fraction of the local radius.
  fn corona(turn: f32, lane: f32, height: f32, mip: f32) -> f32 {
    let t = 2.0 * frame.orbits;
    let rise = abs(height);
    let curl = 0.08 * sin(12.56637 * turn - 0.42 * t);
    let at = vec3f(2.0 * turn + 0.45 * rise - 0.06 * t,
      0.49 * lane + curl - 0.18 * rise, 0.68 * rise - 0.04 * t + select(0.0, 0.5, height < 0.0));
    let cloud = textureSampleLevel(clouds, repeating, at, mip).r * 64.0;
    return min(8.0, cloud) * smoothstep(0.02, 0.13, rise) * (1.0 - smoothstep(0.23, 0.70, rise));
  }

  // Match the two angular modes measured by survey in the gas around the hole.
  fn inflowContrast(a: vec2f) -> f32 {
    let b = vec2f(a.x * a.x - a.y * a.y, 2.0 * a.x * a.y);
    return dot(frame.pattern, vec4f(a, b));
  }

  // Extrapolate the measured angular distribution inward from the sampling shell.
  // The pitch, fine structure and colors below the kernel scale are illustrative.
  fn feedingGas(p: vec3f, angle: f32, lane: f32, reach: f32, mip: f32) -> vec4f {
    let depth = -log(reach);
    let azimuth = angle - 1.4 * frame.spin.y * depth;
    let a = vec2f(cos(azimuth), sin(azimuth));
    let arms = exp2(clamp(5.6 * inflowContrast(a), -4.0, 2.65));
    // Tilt the outer streams toward the measured plane.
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

  // Between the feeding streams and the disk, p is a unit direction and r is in kpc.
  fn nuclearClouds(p: vec3f, r: f32, mip: f32) -> vec4f {
    let width = 0.098 + 0.128 * (1.0 - abs(frame.spin.y));
    let z = p.y / width;
    if (abs(z) > 3.0) { return vec4f(0.0); }
    let streams = exp2(0.76 * inflowContrast(p.zx));

    // Crossfade between two scales of a rotating 3D field. Each radius doubling
    // picks up the next scale at the same location, so the clouds drift inward smoothly.
    let spin = frame.rotation;
    let plane = mat2x2f(cos(spin), sin(spin), -sin(spin), cos(spin)) * p.xz;
    let lane = log2(r * 1000.0) + 0.12 * frame.phase;
    let tile = vec3f(plane, p.y) * (0.42 * exp2(fract(lane)));
    let shift = vec3f(0.38, 0.21, -0.27);
    let a0 = textureSampleLevel(clouds, repeating, tile + floor(lane) * shift, mip - 0.55).rg;
    let a1 = textureSampleLevel(clouds, repeating, 0.5 * tile + (floor(lane) + 1.0) * shift, mip - 1.55).rg;
    let cloud = mix(a0, a1, smoothstep(0.0, 1.0, fract(lane)));
    let body = 0.035 + 0.92 * cloud.g + 0.68 * sqrt(64.0 * cloud.r);
    let gas = exp(-0.64 * z * z) * streams * body;
    // Use warm highlights near the dust sublimation radius as a proxy for infrared light.
    let dust = log(r / max(1e-14, frame.dustRadius));
    let lit = exp(-0.45 * dust * dust) * (0.25 + 0.75 * smoothstep(0.14, 1.22, gas));
    let tint = mix(vec3f(0.30, 0.48, 0.76), vec3f(1.18, 0.56, 0.26), lit);
    let glow = mix(tint, vec3f(1.0, 0.81, 0.59), lit * smoothstep(1.0, 3.5, gas));
    return vec4f(glow, 0.75 * (0.42 + 0.58 * lit) * gas * frame.flux * frame.supply / width);
  }

  fn inflowLight(pixel: vec2f, block: vec2f) -> vec4f {
    let distance = frame.lensDepth / frame.lensMass;
    let ray = lensRay(pixel, distance);
    let threshold = dither(block);
    let hit = accretionDisk(ray, distance, threshold);
    if (frame.supply <= 0.0) { return hit.color; }
    // Overlap the hot volume with the lensed disk, which extends to 56 GM/c².
    let diskEdge = max(56.0, frame.diskRadius / frame.lensMass);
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
    let extent = select(0.70, 1.0, feeding);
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
    // Let the lensed disk take over as the camera enters the emitting layer.
    let resolved = smoothstep(95.0, 335.0, distance);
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
      if (feeding && r > 0.18 * diskEdge) {
        // Lose the large streams' winding deep inside the gas sampling radius.
        let shell = smoothstep(0.002, 0.028, r / reach);
        var gas = vec4f(0.0);
        if (shell < 1.0) { gas = nuclearClouds(p / radius, r * frame.lensMass, mip); }
        if (shell > 0.0) {
          let flow = feedingGas(p / radius, atan2(p.x, p.z), log(r), r / reach, mip);
          let column = vec2f(gas.a * (1.0 - shell), flow.a * shell);
          let total = column.x + column.y;
          gas = vec4f(mix(gas.rgb, flow.rgb, column.y / max(total, 1e-9)), total);
        }
        let taper = smoothstep(0.18, 0.85, r / diskEdge) * (1.0 - smoothstep(0.35, 1.0, r / reach));
        let alpha = 1.0 - exp(-gas.a * taper * visible * width);
        light += through * alpha * gas.rgb;
        through *= 1.0 - alpha;
      }
      if (r >= diskEdge) { continue; }
      let lane = log(r);
      let hot = 1.0 - smoothstep(6.0, 22.0, lane);
      let turn = atan2(p.x, p.z) / 6.283185;
      let altitude = p.y / radius;
      // Sample the bright arcs where the step crosses the disk. The corona fills the full step.
      let dy = dir.y * width;
      let layer = diskSegment(altitude - 0.5 * dy, dy);
      var gas = 0.0;
      var disk = 0.0;
      if (layer.column > 0.0 && r > 14.0 && resolved > 0.0) {
        let point = p + dir * ((layer.mid - 0.5) * width * radius);
        let at = length(point) * closest;
        gas = arcs(atan2(point.x, point.z) / 6.283185, log(at), 0.4 * layer.height, mip - 1.05, 1.0);
        let density = 0.14 + 1.31 * gas / (1.0 + 0.105 * gas);
        disk = density * layer.column * smoothstep(21.0, 54.0, at) * resolved;
      }
      let envelope = smoothstep(6.0, 15.0, r) * (1.0 - smoothstep(0.18, 1.0, r / diskEdge)) * visible;
      let haze = 1.25 * corona(turn, lane, altitude, mip);
      // Thin the hot inner haze so the bright ring can show through it.
      let opacity = (0.065 + 0.39 * frame.supply) * (1.0 - 0.45 * hot);
      let depth = opacity * (disk + haze) * envelope * width;
      let alpha = 1.0 - exp(-depth);
      // Cooler surface clouds absorb the light of hot knots behind them.
      let color = mix(vec3f(0.47, 0.095, 0.12), vec3f(1.0, 0.51, 0.16), hot);
      let bright = mix(color, vec3f(1.25, 1.03, 0.62), (0.34 + 0.38 * hot) * smoothstep(1.6, 8.0, gas));
      let emission = bright * (0.52 + 0.45 * smoothstep(0.38, 1.9, gas));
      let veil = mix(vec3f(0.32, 0.40, 0.76), vec3f(1.0, 0.61, 0.42), exp(-6.0 * abs(altitude)));
      light += through * alpha * mix(emission, veil, haze / max(disk + haze, 1e-6));
      through *= 1.0 - alpha;
    }
    // Only gas between the eye and the hit can light or obscure the disk.
    let gas = smoothstep(9.0, 28.0, distance) * vec4f(light, 1.0 - through);
    return gas + (1.0 - gas.a) * hit.color;
  }
`;
