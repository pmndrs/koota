export const dustFlowCode = /* wgsl */ `
  // Resolve smaller folds in both the surrounding gas and the streams feeding the nucleus.
  fn interiorDetail() -> f32 {
    return 1.0 - smoothstep(0.075, 0.3, frame.distance);
  }

  // Backtrack a parcel in log parsecs and azimuth. Positive rotation carries +z toward +x.
  fn dustSource(p: vec3f, radius: f32) -> vec3f {
    let a = frame.rotation;
    let plane = mat2x2f(cos(a), sin(a), -sin(a), cos(a)) * p.xz;
    let lane = log(radius * 1000.0) + frame.phase;
    return 0.35 * vec3f(plane, p.y) + vec3f(0.24, -0.175, 0.62) * lane;
  }
`;

export const inflowCode = /* wgsl */ `
  ${dustFlowCode}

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

  // The incoming streams stay anchored to the surveyed shell as knots flow through them.
  fn feedingGas(p: vec3f, r: f32, reach: f32, mip: f32) -> vec4f {
    let shell = smoothstep(0.002, 0.028, reach);
    let tilt = frame.spin.y * dot(frame.spin.xz, p.xz) * smoothstep(0.0, 0.45, reach);
    // Inside the Bondi radius the hole's pull gathers the sheet into a thick, clumpy ring, like
    // the one a few parsecs from the Milky Way's center (Genzel, Eisenhauer & Gillessen 2010).
    let held = 1.0 - smoothstep(-0.7, 1.2, log(r / max(frame.influence, 1e-14)));
    let width = (mix(0.12, 0.098, shell) + 0.055 * (1.0 - abs(frame.spin.y))) * (1.0 + 0.6 * held);
    let warp = mix(0.56, 0.32, shell);
    // Skip rays outside the sheet even at the extremes of the warp.
    let height = p.y + tilt - 0.26 * warp;
    if (height > 2.8 * width || height + warp < -2.8 * width) { return vec4f(0.0); }
    let source = dustSource(p, r);
    let bank = textureSampleLevel(clouds, repeating, source, max(mip - 0.48, 2.5)).rg;
    let z = (height + bank.g * warp) / width;
    if (abs(z) > 2.8) { return vec4f(0.0); }

    // The bend weakens with the ratio of circulation to infall and is bounded
    // even deep inside the shell, where the simulation cannot resolve the flow.
    let depth = -log(min(1.0, reach));
    let bend = frame.spin.y * depth / (1.0 + 0.33 * depth);
    let a = mat2x2f(cos(bend), -sin(bend), sin(bend), cos(bend)) * p.zx;
    let streams = max(0.22, 1.0 + 1.25 * inflowContrast(a));
    let uv = source + vec3f(0.1 * bank.g, -0.06 * bank.g, mix(0.075, 0.018, shell) * z);
    let folds = textureSampleLevel(clouds, repeating, uv * 1.86 + 0.25, max(1.0, mip - 1.07)).rg;
    var fine = folds.g;
    if (shell < 1.0) {
      let strand = textureSampleLevel(clouds, repeating, uv * 3.68 + 0.54, mip + 0.7).g;
      fine = mix(strand, fine, shell);
    }
    let veil = 0.14 + 0.8 * bank.g + sqrt(64.0 * bank.r);
    let body = veil * (0.24 + 1.18 * folds.g + 0.75 * sqrt(64.0 * folds.r)) * (0.48 + 1.72 * fine);
    let column = body * exp(-0.7 * z * z);

    // In the outer shell only the cool stream contributes.
    let warmth = smoothstep(0.75, 5.6, depth);
    let cool = mix(vec3f(0.27, 0.45, 0.72), vec3f(0.69, 0.34, 0.21), warmth);
    // Light the thin folds and shade the dense interiors of the outer streams.
    let rim = smoothstep(0.16, 0.64, folds.g);
    let core = smoothstep(0.003, 0.06, folds.r + 0.5 * bank.r);
    let relief = 1.0 + 0.32 * interiorDetail() * shell * (rim - core);
    let edgeLight = mix(cool, vec3f(0.93, 0.74, 0.59), 0.65 * smoothstep(0.45, 2.6, body)) * relief;
    let outer = 0.135 * frame.flux * frame.supply;
    if (shell == 1.0) { return vec4f(edgeLight, outer * streams * column / width); }

    let dust = log(r / max(1e-14, frame.dustRadius));
    let lit = exp(-0.62 * dust * dust);
    let edge = (1.0 - 0.82 * smoothstep(0.27, 1.45, column)) * (0.21 + 0.98 * folds.g + 0.9 * fine);
    let tint = mix(vec3f(0.44, 0.65, 0.99), vec3f(1.28, 0.72, 0.39), lit);
    let face = mix(vec3f(0.06, 0.084, 0.16), tint, edge);
    let glow = mix(vec3f(0.24, 0.36, 0.61), face, smoothstep(-3.1, -0.75, dust));
    let opacity = frame.flux * mix(0.23 * frame.supply, 0.34, smoothstep(-1.65, 0.3, dust));
    let color = mix(glow * (0.71 + 0.58 * frame.supply), edgeLight, shell);
    // A starved hole keeps only thin, hot gas within its reach.
    let strength = mix(opacity, outer, shell) * mix(1.0, mix(0.3, 1.0, frame.thin), held);
    return vec4f(color, strength * streams * column / width);
  }

  fn inflowLight(pixel: vec2f, block: vec2f) -> vec4f {
    let distance = frame.lensDepth / frame.lensMass;
    let threshold = dither(block);
    // Average the four pixels of a block near the center, where the entire
    // shadow can fall between neighboring rays.
    let offset = (pixel - 0.5 * frame.viewport) / frame.pixel;
    let spread = 1.0 - smoothstep(8.0, 16.0, length(offset));
    let count = select(1u, 4u, spread > 0.0);
    var color = vec4f(0.0);
    for (var i = 0u; i < count; i++) {
      let sample = pixel + 0.5 * frame.pixel * spread * cornerOf(i);
      let ray = lensRay(sample, distance);
      let hit = accretionDisk(ray, distance, threshold);
      color += traceInflow(ray, distance, threshold, hit);
    }
    return color / f32(count);
  }

  fn traceInflow(ray: LensRay, distance: f32, threshold: f32, hit: DiskHit) -> vec4f {
    if (frame.supply <= 0.0) { return hit.color; }
    // Overlap the hot volume with the lensed disk, which extends to 56 GM/c².
    let diskEdge = max(56.0, frame.diskRadius / frame.lensMass);
    let reach = frame.radius / frame.lensMass;
    let feeding = frame.flux > 0.001 && reach > diskEdge && distance > 0.1 * diskEdge;
    let outer = select(8.0 * diskEdge, reach, feeding);
    let impact = max(length(ray.side), frame.pixel / frame.scale);
    let closest = impact * distance;
    if (closest >= outer) { return hit.color; }

    // Measure along the ray from its closest approach, in units of that distance.
    // Work in the frame of the hole's spin so the camera can pass through the disk plane.
    let dir = toSpin((vec4f(ray.direction, 0.0) * frame.view).xyz);
    let mid = toSpin((vec4f(ray.direction * ray.along - ray.hole, 0.0) * frame.view).xyz) / impact;
    // The hole's pull turns the incoming sheet into the plane of its disk. Farther out than
    // the Bondi radius the gas keeps the plane it arrived in.
    let hold = log(max(frame.influence / frame.lensMass, 4.0 * diskEdge));

    // The far side approaches the same direction as the lensed sky.
    let bend = deflection(ray);
    let sn = sin(bend);
    let offset = cos(bend) - 1.0;
    let deltaMid = mid * offset + dir * sn;
    let deltaDir = dir * offset - mid * sn;
    // Spread a weak bend from the eye to infinity using the cosine of the
    // local angle. Tighter turns happen inside the region covered by traceDisk.
    let tight = 1.0 - smoothstep(6.0, 10.0, ray.b);
    let sweep = (1.0 - tight) / (1.0 + ray.along);
    let extent = select(0.70, 1.0, feeding);
    let swept = extent + min(2.0, bend);
    let plane = (abs(mid.y) + swept) / max(abs(dir.y) - swept, 0.001);
    let bound = min(2.0 / impact, min(plane, sqrt(outer * outer / (closest * closest) - 1.0)));

    // Space samples along a sinh curve. Keep its scale at least as large
    // as the inner stream radius so rays near the axis still sample the foreground.
    let span = max(1.0, 14.0 / closest);
    let start = -asinh(min(bound, ray.along / impact) / span);
    // Narrow rays through the dust need shorter steps to keep thin folds continuous.
    let inside = 1.0 - smoothstep(0.002, 0.028, distance / max(reach, 1.0));
    let local = inside * smoothstep(0.5, 5.0, frame.lensDepth / max(frame.dustRadius, 1e-14));
    let spanLength = asinh(bound / span) - start;
    // Restore the denser sampling near the hot disk as the dust clears.
    let samples = select(56.0, mix(40.0, 56.0, inside - local), feeding);
    let step = clamp(mix(0.4, 0.105, local), spanLength / 224.0, spanLength / samples);
    let stride = exp(step);
    let jitter = (0.7 + 0.3 * local) * (threshold - 0.5);
    var q = exp(start + (0.5 + jitter) * step);
    let footprint = 90.0 * frame.pixel / (impact * frame.scale);
    // Let the lensed disk take over as the camera enters the emitting layer.
    let resolved = smoothstep(95.0, 335.0, distance);
    var light = vec3f(0.0);
    var through = 1.0;
    for (var i = 0; i < 224; i++) {
      let inv = 1.0 / q;
      let along = 0.5 * span * (q - inv);
      if (along >= bound || along * closest >= hit.depth) { break; }
      let radius = sqrt(1.0 + along * along);
      let fraction = sweep * (ray.along + along / radius) + tight * smoothstep(-1.0, 1.0, along);
      let shift = deltaMid + deltaDir * along;
      let p = mid + dir * along + fraction * shift;
      // The step spans cosh(u) times the scale. Measure it in local radii.
      let width = step * 0.5 * span * (q + inv) / radius;
      q *= stride;
      if (abs(p.y) > radius * extent) { continue; }
      let r = radius * closest;
      // Inside the clouds keep the near column all the way up to the eye.
      let t = along * impact;
      let distant = (1.0 - smoothstep(0.45, 1.4, radius * impact)) * smoothstep(0.0, 0.55, t + ray.along);
      let nearby = (1.0 - smoothstep(0.45, 1.85, t)) * smoothstep(0.0, 0.08, t + ray.along);
      let visible = mix(distant, nearby, local);
      if (visible <= 0.0) { continue; }
      let mip = log2(max(0.41 * samples * width, footprint / radius));
      let lane = log(r);
      if (feeding && r > 0.18 * diskEdge) {
        let lean = smoothstep(log(diskEdge), hold, lane);
        let sheet = normalize(mix(p, fromSpin(p), lean));
        let gas = feedingGas(sheet, r * frame.lensMass, r / reach, mip);
        let taper = smoothstep(0.18, 0.85, r / diskEdge) * (1.0 - smoothstep(0.35, 1.0, r / reach));
        let alpha = 1.0 - exp(-gas.a * taper * visible * width);
        light += through * alpha * gas.rgb;
        through *= 1.0 - alpha;
      }
      let ratio = r / diskEdge;
      if (ratio >= 8.0) { continue; }
      // The disk's own glow fades as its surface cools to 2500 K. It carries on as an ember to
      // 1000 K at 3.4 times that radius, where dust condenses and the disk's light lifts it and
      // the gas around it into clouds. Lit by the hot inner disk they glow in hydrogen's lines
      // until the lifted dust is burned away (Czerny & Hryniewicz 2011).
      let fade = 1.0 - smoothstep(0.18, 1.0, ratio);
      let ember = 0.35 * (1.0 - smoothstep(1.0, 3.4, ratio));
      let rise = log(ratio / 3.4);
      let altitude = p.y / radius;
      let lifted = smoothstep(-0.7, 0.2, rise) * (1.0 - smoothstep(0.2, 0.86, rise)) *
        (1.0 - smoothstep(0.1, 0.24, abs(altitude))) * frame.thin;
      if (fade + ember + lifted <= 0.0) { continue; }
      let hot = 1.0 - smoothstep(6.0, 22.0, lane);
      let turn = atan2(p.x, p.z) / 6.283185;
      // Clip the bent path to the thin disk using its local tangent. The tight
      // turn is complete before the outer disk starts at 21 GM/c².
      let tangent = dir + fraction * deltaDir + shift * (sweep / (radius * radius * radius));
      let dy = (tangent.y - altitude * along / radius) * width;
      let layer = diskSegment(altitude - 0.5 * dy, dy);
      var gas = 0.0;
      var disk = 0.0;
      if (layer.column > 0.0 && r > 14.0 && resolved > 0.0) {
        let point = p + tangent * ((layer.mid - 0.5) * width * radius);
        let at = length(point) * closest;
        gas = arcs(atan2(point.x, point.z) / 6.283185, log(at), 0.4 * layer.height, mip - 1.05, 1.0);
        let density = 0.14 + 1.31 * gas / (1.0 + 0.105 * gas);
        // The cool outer disk gives way to the swollen flow of a starved hole.
        disk = density * layer.column * smoothstep(21.0, 54.0, at) * resolved * frame.thin * max(fade, ember);
      }
      let envelope = smoothstep(6.0, 15.0, r) * visible;
      var wisps = 0.0;
      if (fade + lifted > 0.0) { wisps = corona(turn, lane, altitude, mip); }
      // The clouds stay near the disk and only their dense cores show.
      let clumps = 2.0 * lifted * smoothstep(2.2, 7.5, wisps);
      let haze = mix(2.0, 1.25, frame.thin) * wisps * (fade + clumps);
      // Thin the hot inner haze so the bright ring can show through it.
      let opacity = (0.065 + 0.39 * frame.supply) * (1.0 - 0.45 * hot);
      let depth = opacity * (disk + haze) * envelope * width;
      let alpha = 1.0 - exp(-depth);
      // Cooler surface clouds absorb the light of hot knots behind them.
      // The disk dims outward with its color. Its knots are hotter and wash out toward white.
      let color = diskColor(lane);
      let knots = (0.34 + 0.38 * hot) * smoothstep(1.6, 8.0, gas);
      let bright = mix(color * (0.55 + 0.45 * color.b), 1.25 * mix(color, vec3f(1.0), 0.2), knots);
      let emission = bright * (0.52 + 0.45 * smoothstep(0.38, 1.9, gas));
      // The clouds take the rose of the galaxy's ionized hydrogen.
      let wisp = mix(vec3f(0.32, 0.40, 0.76), color, exp(-6.0 * abs(altitude)));
      let veil = mix(wisp, vec3f(1.0, 0.47, 0.62) * (0.3 + 0.14 * wisps), clumps / max(fade + clumps, 1e-6));
      light += through * alpha * mix(emission, veil, haze / max(disk + haze, 1e-6));
      through *= 1.0 - alpha;
    }
    // Only gas between the eye and the hit can light or obscure the disk.
    let gas = smoothstep(9.0, 28.0, distance) * vec4f(light, 1.0 - through);
    return gas + (1.0 - gas.a) * hit.color;
  }
`;
