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
    if (u <= 1.0 / 56.0 || u >= 1.0 / 4.8) {
      return 0.0;
    }
    let r = 1.0 / u;
    let radius = log(r / 6.0);
    let angle = atan2(direction.x, direction.z);
    let spiral = angle / 6.283185 + 0.27 * radius;
    let eddies = flow(spiral, radius, 6.0, 9.0) - 0.5;
    let streaks = flow(spiral, radius + 0.12 * eddies, 18.0, 23.0) - 0.5;
    let density = exp2(3.5 * eddies + 3.8 * streaks);
    // Hot streams overlap the inner edge of the volume before joining the disk.
    let fade = smoothstep(4.8, 6.2, r) * (1.0 - smoothstep(27.0, 56.0, r));
    let streams = 0.2 * smoothstep(9.0, 22.0, r) * frame.heat * plunge(angle, log(r));
    let boost = 1.0 / (1.0 + momentum * u * sqrt(u));
    return density * fade * (pow(7.0 * u, 2.8) + streams) * boost * boost;
  }

  // Trace a Schwarzschild light ray through an angle in its orbital plane. The two components
  // are inverse radius u and its slope with angle. Leapfrog steps solve u'' = 3u² - u.
  fn traceDisk(start: vec2f, angle: f32) -> vec2f {
    let step = angle / 12.0;
    var u = start.x;
    var slope = start.y;
    for (var i = 0; i < 12; i++) {
      u += slope * step * 0.5;
      if (u >= 0.5 || u <= 0.0) {
        return vec2f(0.0);
      }
      slope += step * u * (3.0 * u - 1.0);
      u += slope * step * 0.5;
    }
    return vec2f(u, slope);
  }

  // Sample at the centers of the same two pixel blocks that dither the galaxy.
  fn accretionDisk(pixel: vec2f, threshold: f32, background: vec3f) -> vec3f {
    if (frame.lensMass <= 0.0 || frame.heat <= 0.0) {
      return background;
    }
    let distance = frame.lensDepth / frame.lensMass;
    if (distance >= 1e11 || distance <= 3.0) { return background; }
    let shadow = frame.scale * shadowRadius / (distance * frame.pixel);
    // Adjust to the bright nucleus and crossfade as the inner disk resolves.
    let near = frame.heat * (1.0 - smoothstep(12.0, 22.0, log(distance)));
    let starlight = smoothstep(0.45, 0.95, luminance(background));
    var sky = background * (1.0 - 0.72 * near * (1.0 - starlight));
    let ray = lensRay(pixel, distance);
    let b = ray.b;
    if (frame.supply > 0.0) {
      let gas = textureLoad(inflow, vec2i(blockAt(pixel)), 0);
      let weight = smoothstep(9.0, 28.0, distance) * (1.0 - smoothstep(1e10, 1e11, distance));
      sky += weight * smoothstep(shadowRadius, 11.0, b) * (gas.rgb - gas.a * sky);
    }
    if (shadow < 1.0 || b <= 0.0 || b > 58.0) {
      return sky;
    }

    // A ray crosses the galaxy's xz plane directly, then half a turn later on the lensed
    // image of the opposite side of the disk (Gralla, Holz & Wald 2019).
    let view = transpose(frame.view);
    let eye = (view * vec4f(-ray.hole, 0.0)).xyz;
    let tangent = (view * vec4f(normalize(ray.side), 0.0)).xyz;
    // Measure from a quarter turn so a horizontal ray crosses at exactly that angle.
    // A minimum height keeps the disk visible edge on.
    let rise = select(-tangent.y, tangent.y, eye.y >= 0.0);
    let angle = 1.5707963 + atan(rise / max(abs(eye.y), 0.035));
    let direction = eye * cos(angle) + tangent * sin(angle);
    let momentum = cross(eye, tangent).y * b;
    let first = traceDisk(vec2f(1.0 / distance, ray.along / b), angle);
    var light = plasma(first.x, direction, momentum);
    if (b > shadowRadius && b < 15.0 && first.x > 0.0) {
      let second = traceDisk(first, 3.141593);
      light += 0.65 * plasma(second.x, -direction, momentum);
    }
    let rim = exp(-5.0 * abs(b - shadowRadius) - 0.16 * momentum);
    let heat = (light + rim) * frame.heat * smoothstep(1.0, 9.0, shadow);
    // Dither between a handful of heat colors, letting the sky through in the gaps
    let palette = array(sky, vec3f(0.41, 0.20, 0.23), vec3f(0.79, 0.31, 0.22),
      vec3f(1.0, 0.57, 0.25), vec3f(1.0, 0.81, 0.45), vec3f(1.0, 0.97, 0.82));
    return palette[u32(5.0 * heat / (heat + 0.65) + threshold)];
  }
`;
