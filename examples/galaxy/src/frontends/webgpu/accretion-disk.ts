// The simulation supplies the feeding rate. The disk is smaller than a gas particle, so its
// glowing knots and their motion are illustrative.
export const diskCode = /* wgsl */ `
  fn knot(lane: f32, index: f32) -> f32 {
    var p = fract(vec3f(lane, index, lane) * vec3f(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  // Each lane orbits at a speed proportional to radius to the power -3/2. Blend neighboring
  // lanes so knots shear apart without winding the whole texture tighter with every orbit.
  fn orbit(turn: f32, lane: f32, lanes: f32, knots: f32) -> f32 {
    let rate = 0.43 * exp(-1.5 * lane / lanes);
    let at = fract(turn - frame.viewTime * rate) * knots;
    let i = floor(at);
    let next = select(i + 1.0, 0.0, i + 1.0 >= knots);
    return mix(knot(lane + knots, i), knot(lane + knots, next), smoothstep(0.0, 1.0, fract(at)));
  }

  fn flow(turn: f32, radius: f32, lanes: f32, knots: f32) -> f32 {
    let at = radius * lanes;
    let a = orbit(turn, floor(at), lanes, knots);
    let b = orbit(turn, floor(at) + 1.0, lanes, knots);
    return mix(a, b, smoothstep(0.0, 1.0, fract(at)));
  }

  // Gas moving toward the eye beams more light into it than gas moving away.
  fn plasma(u: f32, direction: vec3f, momentum: f32) -> f32 {
    let r = 1.0 / u;
    let radius = log(r / 6.0);
    let angle = atan2(direction.x, direction.z);
    let spiral = angle / 6.283185 + 0.27 * radius;
    let eddies = flow(spiral, radius, 6.0, 9.0) - 0.5;
    let streaks = flow(spiral, radius + 0.12 * eddies, 18.0, 23.0) - 0.5;
    let density = exp2(3.5 * eddies + 3.8 * streaks);
    // Hot streams overlap the inner edge of the volume before joining the disk.
    let streams = 0.2 * smoothstep(9.0, 22.0, r) * frame.heat * plunge(angle, log(r));
    let boost = 1.0 / (1.0 + momentum * u * sqrt(u));
    return density * (pow(7.0 * u, 2.8) + streams) * boost * boost;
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
    // Half-thickness as a fraction of the local radius.
    let height = 0.016;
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

      // Clip the segment to both faces, even if the eye starts inside the disk.
      let dy = next.y - radial.y;
      let faces = vec2f(-height, height);
      let clip = saturate((faces - radial.y) / select(dy, 1e-7, abs(dy) < 1e-7));
      let width = abs(clip.y - clip.x);
      let mid = 0.5 * (clip.x + clip.y);
      let at = mix(u, end, mid);
      if (width > 0.0 && at > 1.0 / 56.0 && at < 1.0 / 4.8) {
        let r = 1.0 / at;
        let direction = mix(radial, next, mid);
        // Average the vertical density 1 - z² over the clipped segment.
        let z = direction.y / height;
        let span = dy * width / height;
        let profile = max(0.0, 1.0 - z * z - span * span / 12.0);
        let fade = smoothstep(4.8, 6.2, r) * (1.0 - smoothstep(27.0, 56.0, r));
        // Fade gas at the eye and temper the brightness of long grazing paths.
        let visible = smoothstep(0.0, 0.55, length(eye - direction * (r / distance)));
        let path = width * (0.26 * abs(dy) + 0.012 * step * r / b);
        let alpha = 1.0 - exp(-fade * profile * visible * path / height);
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
    // A captured ray still collects light on the way in.
    let limit = select(2.0 * distance, 0.0, ray.b <= shadowRadius);
    let miss = DiskHit(vec4f(0.0), limit);
    let shadow = frame.scale * shadowRadius / (distance * frame.pixel);
    if (shadow < 1.0 || ray.b > 58.0) { return miss; }

    let disk = traceDisk(ray, distance);
    let heat = disk.intensity * frame.heat * smoothstep(1.0, 9.0, shadow);
    // The gaps in the dither let the ray continue through the disk.
    let level = u32(5.0 * heat / (heat + 0.65) + threshold);
    if (level == 0u) { return miss; }
    let palette = array(vec3f(0.41, 0.20, 0.23), vec3f(0.79, 0.31, 0.22),
      vec3f(1.0, 0.57, 0.25), vec3f(1.0, 0.81, 0.45), vec3f(1.0, 0.97, 0.82));
    return DiskHit(vec4f(palette[level - 1u], 1.0), min(limit, disk.depth));
  }
`;
