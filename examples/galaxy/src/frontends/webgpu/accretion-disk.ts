// Mass sets the length and time scales, and accretion sets the light. The simulation cannot
// resolve individual streams here, so their shape and lifetime are illustrative.
export const diskCode = /* wgsl */ `
  // Each generation samples a different slice of the same turbulent volume.
  fn arc(turn: f32, lane: f32, height: f32, epoch: f32, mip: f32) -> f32 {
    let q = vec3f(turn + epoch * 0.38197, 0.84 * lane, 0.104 * height + 0.213 * epoch);
    let cloud = textureSampleLevel(clouds, repeating, q, mip).rg;
    return 0.04 + 47.0 * cloud.r + 0.65 * cloud.g;
  }

  fn arcs(turn: f32, lane: f32, height: f32, mip: f32, scale: f32) -> f32 {
    // The small knots follow Keplerian shear. Broad patterns can lag the moving gas
    // (Conroy et al. 2023). Speed up distant arcs so they still move in viewing time.
    let x = lane - log(6.0);
    let omega = exp(-1.5 * max(x, 0.0));
    let pattern = mix(0.105 * exp(-0.045 * x), 0.38, omega);
    let speed = select(pattern, omega, scale > 1.0);

    // Overlap two generations so a stretched arc fades before it winds into a ring.
    let cycle = scale * (0.76 * frame.orbits - 0.13 * lane);
    let age = vec2f(fract(cycle) + 1.0, fract(cycle)) / (0.76 * scale);

    // Trace a slow inward drift back in log radius. Inside the last stable orbit at
    // 6 GM/c², approximate the accelerating plunge and shear (Mummery & Stone 2024).
    let fall = max(0.0, -x) * (1.0 - exp(-1.5 * age));
    let source = scale * (lane + fall + 0.018 * age);
    let angle = scale * (turn - age * speed - 0.65 * fall);
    let a = arc(angle.x, source.x, height, floor(cycle) - 1.0, mip);
    let b = arc(angle.y, source.y, height, floor(cycle), mip);
    return mix(a, b, smoothstep(0.0, 1.0, fract(cycle)));
  }

  // Gas moving toward the eye beams more light into it than gas moving away.
  fn plasma(u: f32, direction: vec3f, momentum: f32) -> f32 {
    let r = 1.0 / u;
    let turn = atan2(direction.x, direction.z) / 6.283185;
    let lane = log(r);
    let bands = arcs(turn, lane, 0.0, 1.35, 1.0);
    let knots = arcs(turn, lane, 0.0, 1.65, 3.0);
    let density = (0.075 + 1.05 * sqrt(bands)) * (0.54 + sqrt(knots));
    let streams = 0.26 * smoothstep(9.0, 22.0, r) * frame.heat;
    let boost = 1.0 / (1.0 + momentum * u * sqrt(u));
    return density * (pow(6.7 * u, 2.45) + streams) * boost * boost;
  }

  struct DiskSegment { mid: f32, height: f32, column: f32 };

  // Clip both straight and lensed rays to the same thin layer. Heights are in local radii.
  fn diskSegment(y: f32, dy: f32) -> DiskSegment {
    let halfHeight = 0.016;
    let faces = vec2f(-halfHeight, halfHeight);
    let clip = saturate((faces - y) / select(dy, 1e-7, abs(dy) < 1e-7));
    let width = abs(clip.y - clip.x);
    let mid = 0.5 * (clip.x + clip.y);
    // Average 1 - z² over the overlap even when a single step crosses the entire disk.
    let z = (y + mid * dy) / halfHeight;
    let span = dy * width / halfHeight;
    let profile = max(0.0, 1.0 - z * z - span * span / 12.0);
    return DiskSegment(mid, z, width * profile / halfHeight);
  }

  // Integrate through a thin layer around the galaxy's xz plane. A ray can pass through
  // it several times as it bends around the hole (Gralla, Holz & Wald 2019).
  struct DiskLight { intensity: f32, depth: f32 };

  fn traceDisk(ray: LensRay, distance: f32) -> DiskLight {
    let view = transpose(frame.view);
    let eye = (view * vec4f(-ray.hole, 0.0)).xyz;
    let dir = (view * vec4f(ray.direction, 0.0)).xyz;
    // An axial ray changes radius without turning.
    let b = max(ray.b, 1e-6);
    var radial = eye;
    var tangent = (view * vec4f(ray.side / max(length(ray.side), 1e-7), 0.0)).xyz;
    let momentum = cross(eye, tangent).y * b;
    var light = 0.0;
    var depth = 0.0;
    var through = 1.0;

    // In the ray's orbital plane the inverse radius u obeys u'' = 3u² - u.
    // Limit both the angle and the fractional change in radius per leapfrog step.
    var u = 1.0 / distance;
    var slope = ray.along / b;
    for (var i = 0; i < 80; i++) {
      let step = min(0.12, 0.14 * b * max(u, 1.0 / 56.0));
      let halfSlope = slope + 0.5 * step * u * (3.0 * u - 1.0);
      let end = u + step * halfSlope;
      let next = cos(step) * radial + sin(step) * tangent;

      let dy = next.y - radial.y;
      let layer = diskSegment(radial.y, dy);
      let at = mix(u, end, layer.mid);
      if (layer.column > 0.0 && at > 1.0 / 56.0 && at < 1.0 / 3.4) {
        let r = 1.0 / at;
        let direction = mix(radial, next, layer.mid);
        let fade = smoothstep(3.4, 7.0, r) * (1.0 - 2.0 * at) * (1.0 - smoothstep(27.0, 56.0, r));
        // Fade gas at the eye and temper the brightness of long grazing paths.
        let visible = smoothstep(0.0, 0.55, length(eye - direction * (r / distance)));
        let path = 0.26 * abs(dy) + 0.012 * step * r / b;
        let alpha = 1.0 - exp(-fade * layer.column * visible * path);
        let contribution = 3.0 * through * alpha * plasma(at, direction, momentum);
        depth += contribution * dot(direction, dir) * r;
        light += contribution;
        through *= 1.0 - alpha;
      }
      if (end >= 0.5 || end <= 0.0 || through < 0.01) { break; }
      u = end;
      slope = halfSlope + 0.5 * step * u * (3.0 * u - 1.0);
      tangent = cos(step) * tangent - sin(step) * radial;
      radial = next;
    }
    // Project the light-weighted depth onto the straight inflow ray.
    // The photon ring sits at closest approach (depth zero).
    light += exp(-5.0 * abs(b - shadowRadius) - 0.16 * momentum);
    return DiskLight(light, depth / max(1e-9, light));
  }

  // Signed depth along the inflow ray from its closest approach, in GM / c².
  struct DiskHit { color: vec4f, depth: f32 };

  fn accretionDisk(ray: LensRay, distance: f32, threshold: f32) -> DiskHit {
    // The disk can span the screen while its shadow is still smaller than one pixel.
    // Magnify just the inner rays until the true shadow reaches twelve CSS pixels.
    let shadow = frame.scale * shadowRadius / (distance * frame.pixel);
    let detail = diskDetail();
    let boost = 5.6 * detail * (1.0 - smoothstep(0.0, 12.0, shadow));
    let size = shadow + boost;
    var inner = ray;
    var shade = 0.0;
    if (boost > 0.0) {
      let offset = ray.b * shadow / shadowRadius;
      let local = boost * (1.0 - smoothstep(1.1 * size, 2.2 * size, offset));
      inner.b *= shadow / (shadow + local);
      // Let the glow show through the shrinking shadow. Foreground gas can still cross it.
      shade = saturate(0.5 + 0.5 * (size - offset)) * min(detail * detail, 0.5 * boost);
    }
    let limit = select(2.0 * distance, 0.0, inner.b <= shadowRadius);
    let miss = DiskHit(vec4f(0.0, 0.0, 0.0, shade), limit);
    if (size < 1.0 || inner.b > 58.0) { return miss; }

    let disk = traceDisk(inner, distance);
    let heat = disk.intensity * frame.heat * smoothstep(1.0, 9.0, size);
    // The gaps in the dither let the ray continue through the disk.
    let level = u32(5.0 * heat / (heat + 0.65) + threshold);
    if (level == 0u) { return miss; }
    let palette = array(vec3f(0.41, 0.20, 0.23), vec3f(0.79, 0.31, 0.22),
      vec3f(1.0, 0.57, 0.25), vec3f(1.0, 0.81, 0.45), vec3f(1.0, 0.97, 0.82));
    return DiskHit(vec4f(palette[level - 1u], 1.0), min(limit, disk.depth));
  }
`;
