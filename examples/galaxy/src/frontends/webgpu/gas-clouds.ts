export const gasCloudCode = /* wgsl */ `
  // Gas and dust share the projected kernel and move together.
  struct GasVaryings {
    @builtin(position) position: vec4f,
    @location(0) corner: vec2f,
    @location(1) @interpolate(flat) behind: vec4f,
    @location(2) @interpolate(flat) front: vec4f,
    @location(3) @interpolate(flat) depth: vec2f,
    @location(4) offset: vec3f,
    @location(5) @interpolate(flat) toCenter: vec3f,
    @location(6) @interpolate(flat) seed: vec3f,
    @location(7) @interpolate(flat) flow: vec3f,
    @location(8) @interpolate(flat) detail: vec4f,
    @location(9) @interpolate(flat) strength: f32,
  };

  struct GasLight {
    @location(0) behind: vec4f,
    @location(1) front: vec4f,
    @location(2) moments: vec4f,
  };

  // The share of the projected diameter that fits within the diffuse halo's size limit.
  fn cloudExtent(pixels: f32) -> f32 {
    return min(1.0, frame.largest / max(pixels, 1.0));
  }

  // Let resolved clouds and nebulae overlap beyond the halo's size limit.
  fn cloudSpread(pixels: f32, amount: f32) -> f32 {
    return 1.0 + 0.7 * amount * (1.0 - cloudExtent(pixels));
  }

  // Project a long axis fixed in the galaxy. Looking along it foreshortens
  // the cloud. The third component tracks the change in projected area.
  fn footprint(corner: vec2f, axis: vec3f, width: f32, elongation: f32) -> vec3f {
    let direction = (frame.view * vec4f(axis, 0.0)).xy;
    let offset = corner + elongation * direction * dot(corner, direction);
    return vec3f(width * offset, width * width * (1.0 + elongation * dot(direction, direction)));
  }

  const frequency = 0.48;

  // A gas texel covers two page pixels. Blend in finer structure as it resolves.
  fn cloudDetail(pixels: f32) -> vec4f {
    let mip = log2(frequency * f32(textureDimensions(clouds).x) * 4.0 / max(pixels, 1.0));
    return vec4f(mip, smoothstep(20.0, 100.0, pixels),
      smoothstep(190.0, 520.0, pixels), smoothstep(600.0, 1500.0, pixels));
  }

  @group(2) @binding(5) var cloudDensity: texture_3d<f32>;
  override coarse: bool;
  const detailThreshold = 0.005;

  // Keep dense ridges longer than faint gas as the local volume takes over.
  fn projectedDetail() -> f32 {
    return 1.0 - smoothstep(0.0, 0.76, frame.inside);
  }

  @vertex
  fn gasVertex(
    @builtin(vertex_index) index: u32,
    @builtin(instance_index) instance: u32,
  ) -> GasVaryings {
    let at = 3u * instance;
    let p = vec3f(positions[at], positions[at + 1u], positions[at + 2u]);
    let view = frame.view * vec4f(p, 1.0);
    // The inner 80% of the radius contains over 99.9% of the projected mass.
    let corner = 0.8 * cornerOf(index);
    // Inside a cloud, only the part ahead of the eye contributes. Its depth
    // spread keeps the projection finite as the center passes the camera.
    let radius = 0.5 * sizes[instance];
    var projectedShare = 1.0;
    if (frame.inside > 0.0) {
      // Deposit the rest in the 3D grid, including gas around the eye.
      projectedShare -= frame.inside * localShare(p - frame.origin, radius);
      if (projectedShare <= 0.0) { return GasVaryings(); }
    }
    let sigma = radius * 0.25;
    let visible = smoothstep(-2.0 * sigma, 2.0 * sigma, -view.z);
    if (visible == 0.0) { return GasVaryings(); }
    let depth = length(vec2f(max(0.0, -view.z), sigma));
    let plane = vec4f(view.xy, -depth, 1.0);
    let wanted = sizes[instance] * frame.scale / depth;
    let pixels = wanted / frame.pixel;
    let extent = cloudExtent(pixels);
    let tint = vec3f(lights[at], lights[at + 1u], lights[at + 2u]);
    // (1 - r²)^6 approximates the projected Wendland C2 kernel. Its mean over the
    // square is π/28. Dust is the mean column and tint is the peak brightness.
    let thickness = opacities[instance] * (28.0 / 3.14159265);
    let strength = max(thickness, 0.4 * luminance(tint));
    // Diffuse gas stretches along the flow before it gathers into dense knots.
    let shape = smoothstep(0.001, 0.012, strength);
    let dense = smoothstep(0.08, 0.36, strength);
    let spread = cloudSpread(pixels, shape * mix(2.4, 1.0, dense));
    let seed = scatter(mixBits(u32(keys[instance])));
    let velocity = vec3f(drifts[at], drifts[at + 1u], drifts[at + 2u]);
    let flow = velocity * inverseSqrt(dot(velocity, velocity) + 0.0016);
    // Dusty clouds in a moving stream share its direction.
    let stream = smoothstep(0.02, 0.45, thickness) * dot(flow, flow);
    let axis = flow + (0.7 - 0.57 * stream) * seed;
    let elongation = shape * smoothstep(30.0, 130.0, pixels) * (1.0 + 0.42 * stream);
    let projected = footprint(corner, axis * inverseSqrt(0.04 + dot(axis, axis)),
      spread * (1.0 - 0.24 * elongation), 1.05 * elongation);
    let placed = placeQuad(frame.projection * plane, projected.xy, wanted, layer.smallest);
    // Spreading the light over a larger area dilutes it, but the same folds stay visible.
    let kept = visible * placed.kept * projectedShare;
    // Only broad, smooth kernels can use the coarser grid. Crossfade before
    // even the peak of the cloud begins to show structure.
    let remaining = projectedDetail();
    let peak = strength * kept * remaining * remaining;
    let diffuse = 1.0 - smoothstep(0.004, detailThreshold, peak);
    let broad = diffuse * smoothstep(100.0, 160.0, pixels);
    let share = select(1.0 - broad, broad, coarse);
    if (share <= 0.0) { return GasVaryings(); }
    let column = kept * share / projected.z;
    let light = split(tint * column, thickness * column, depth);
    // Measure the viewing ray in cloud radii along the galaxy's axes.
    let offset = (vec4f(projected.xy * extent, 0.0, 0.0) * frame.view).xyz;
    let toCenter = (vec4f(plane.xyz, 0.0) * frame.view).xyz / radius;
    return GasVaryings(placed.position, corner, light.behind, light.front,
      vec2f(pastFocus(depth), sigma / 16.0), offset, toCenter, seed, flow,
      cloudDetail(pixels), strength * kept);
  }

  fn stretch(p: vec3f, flow: vec3f) -> vec3f {
    return p - 0.68 * dot(p, flow) * flow;
  }

  fn density(p: vec3f, mip: f32) -> f32 {
    return textureSampleLevel(cloudDensity, repeating, p, mip).r * (255.0 / 4.0);
  }

  fn folds(p: vec3f, mip: f32) -> f32 {
    return textureSampleLevel(clouds, repeating, p, mip).g * 4.0;
  }

  // Sample the folds near the middle of the chord where the gas is densest.
  fn filaments(p: vec3f, step: vec3f, mip: f32, fine: vec2f) -> f32 {
    if (fine.x <= 0.0) { return 1.0; }
    let ridge = folds(p.yzx * 3.0, mip + 1.5);
    var wisps = mix(1.0, ridge, 0.88 * fine.x);
    if (fine.y > 0.0) {
      let knots = folds((p - 0.15 * step).zxy * 9.0, mip + 3.0);
      wisps *= mix(1.0, knots, 0.72 * fine.y);
    }
    return wisps;
  }

  // Large folds open gaps between knots and carry wisps beyond the core.
  fn coverage(seed: vec3f, closest: vec3f) -> f32 {
    let sheet = folds(seed + (0.14 + 0.1 * seed.z) * closest, 2.8);
    return smoothstep(0.33, 1.68, sheet);
  }

  // Let blue starlight pick out the folds ahead of the warm emission.
  // Bright edges give way to wisps as the stars clear their surroundings.
  fn illumination(tint: vec3f, age: f32, knots: f32) -> vec3f {
    let scattered = vec3f(0.14, 0.24, 0.48) * tint.r * smoothstep(-1.9, -0.45, age);
    let lit = smoothstep(-0.5, 0.46, age);
    let edge = 1.0 - smoothstep(0.15, 0.9, abs(age - 0.36));
    let cleared = smoothstep(0.45, 2.8, age) * (1.0 - knots);
    return mix(scattered, tint * (1.0 + 0.58 * edge - 0.65 * cleared), lit);
  }

  // A rippled clearing front approximates the structure below the gas smoothing length.
  // The strongest emission is where the ray grazes the front.
  fn resolvedNebula(in: Varyings, ray: vec3f, tint: vec3f, scale: f32, mip: f32) -> vec4f {
    let along = dot(ray, in.toCloud.xyz);
    let closest = along * ray - in.toCloud.xyz;
    let r2 = mix(dot(in.corner, in.corner), dot(closest, closest), in.toCloud.w);
    if (r2 >= 1.0) { discard; }
    let chord = sqrt(max(1e-6, 1.0 - r2));
    let visible = smoothstep(-chord, chord, along);
    if (visible <= 0.0) { discard; }

    let axis = in.clearing.xyz;
    let age = in.clearing.w;
    // Flow flattens the curved front along one axis and can bend it back into a fold.
    // Find the tangent along the ray, damping the shift where the curvature vanishes.
    let flow = in.front.xyz;
    let bend = in.front.w;
    let tilt = dot(ray, flow);
    let slope = tilt * dot(closest, flow) - dot(ray, axis);
    let curvature = bend - tilt * tilt;
    let shift = slope * curvature / (curvature * curvature + 0.14);
    let path = along + shift;
    let tangent = closest + shift * ray;

    // All four pockets sample the same parent cloud at the tangent point.
    let q = in.parent.xyz + in.parent.w * tangent;
    let bank = folds(q, 3.15);
    let ripple = folds(q * 4.2, 2.1);
    let curl = folds(q * 10.0, max(1.35, mip + 1.0));
    let cleared = smoothstep(-0.5, 4.6, age);
    let torn = smoothstep(-0.42, 0.36, in.cloud.x);
    let edge = -0.27 + 0.33 * cleared + mix(0.17, 0.45, torn) * (bank - 0.6)
      + mix(0.035, 0.13, torn) * (ripple - 0.55) + 0.014 * curl;
    let side = dot(tangent, axis);
    let reach = dot(tangent, flow);
    let gap = side + 0.5 * (bend * dot(tangent, tangent) - reach * reach) - edge;

    // A sheet seen face on glows more diffusely than its rim.
    let facing = smoothstep(0.18, 0.85, abs(slope - curvature * shift));
    let width = 0.008 + 0.01 * ripple + 0.009 * torn + 0.046 * facing;
    let lit = smoothstep(0.42, 1.35, bank + 0.31 * ripple + 0.24 * side);
    let spacing = 0.073 * (ripple - 0.4) + 0.14 * in.cloud.z;
    let branch = smoothstep(0.28, 1.14, curl) * exp2(-abs(gap + spacing) / 0.017);
    let filament = exp2(-abs(gap) / width) * (1.0 - 0.79 * facing) + 0.61 * branch * (1.0 - facing);
    let haze = exp2(-abs(gap) * 6.0) * (0.24 + 0.37 * bank + 0.17 * ripple);
    let wisps = folds(in.cloud.xyz + scale * closest, max(0.9, mip));
    let veil = (0.035 + 0.16 * lit) * (0.27 + 0.73 * wisps) * exp(-r2 * layer.sharpness);
    let rim = filament * (0.65 + 0.89 * curl) * smoothstep(-0.1, 0.35, path);
    let edges = lit * (haze * (0.32 + 0.16 * wisps) + rim);
    let arrival = 0.3 + 0.9 * dot(closest, axis) + 0.6 * lit;
    let light = illumination(tint, age - arrival, lit);

    // Dust attenuates the rim at its own depth, including during a flythrough.
    let depth = -0.5 * layer.size * max(0.01, path) * (frame.view * vec4f(ray, 0.0)).z;
    return vec4f(light * (veil + edges) * (1.0 - r2) * visible, depth);
  }

  // Return light and its depth for foreground dust and lensing.
  fn nebula(in: Varyings) -> vec4f {
    let scale = frequency * (0.92 + 0.8 * in.cloud.x);
    let detail = cloudDetail(in.cloud.w * frequency / scale);
    let age = in.clearing.w;
    // Soften distant stellar nurseries as the camera enters the nuclear gas.
    let near = 1.0 - smoothstep(0.04, 0.65, frame.distance);
    let tint = in.tint * (1.0 - 0.67 * near);

    let uv = (in.position.xy - 0.5 * frame.viewport) * vec2f(1.0, -1.0) / frame.scale;
    let ray = normalize((vec4f(uv, -1.0, 0.0) * frame.view).xyz);
    let resolved = smoothstep(56.0, 195.0, in.cloud.w);
    var threads = vec4f(0.0);
    if (resolved > 0.0) {
      threads = resolvedNebula(in, ray, tint, scale, detail.x);
      if (resolved == 1.0) { return threads; }
    }

    let r2 = dot(in.corner, in.corner);
    if (r2 >= 1.0) { discard; }
    let glow = exp(-r2 * layer.sharpness) * (1.0 - r2);
    let distant = glow * illumination(tint, age - 0.6, 0.5);
    if (detail.y <= 0.0) { return vec4f(distant, in.depth); }
    let offset = (vec4f(in.offset, 0.0, 0.0) * frame.view).xyz;
    let closest = offset - dot(offset, ray) * ray;
    // Hold the large folds in the parent cloud's frame. A little shear
    // carries the finer strands along the cloud as it clears.
    let cover = coverage(in.cloud.xyz, closest);
    let axis = in.clearing.xyz;
    let drift = axis * (0.016 * max(age, 0.0) * (1.0 - 0.68 * cover));
    let p = in.cloud.xyz + scale * closest - drift;
    let step = scale * ray * sqrt(max(0.0, 1.0 - dot(closest, closest)));
    let a = folds(p - 0.24 * step, detail.x);
    let b = folds(p, detail.x);
    let c = folds(p + 0.24 * step, detail.x);
    let wisps = filaments(p, step, detail.x, detail.zw);
    let envelope = exp(-r2 * mix(6.0, 1.6, cover)) * (0.18 + 1.55 * cover) * (1.0 - r2);
    let gas = mix(1.0, (a + 2.0 * b + c) * 0.25, 0.62 * detail.y);
    let knots = smoothstep(0.35, 1.75, gas * wisps);
    let arrival = 0.3 + 0.9 * dot(closest, axis) + 0.6 * cover + 0.38 * (knots - 0.5);
    let light = illumination(tint, age - arrival, knots);
    let structure = envelope * gas * mix(1.0, wisps, 0.45 - 0.30 * near);
    let base = mix(distant, structure * light, detail.y * (1.0 - 0.4 * near));
    return mix(vec4f(base, in.depth), threads, resolved);
  }

  @fragment
  fn gasFragment(in: GasVaryings) -> GasLight {
    let r = 1.0 - dot(in.corner, in.corner);
    if (r <= 0.36) { discard; }
    let cube = r * r * r;
    let weight = cube * cube * smoothstep(0.36, 0.44, r);
    let past = in.depth.x;
    let sigma = in.depth.y;
    var moments = vec3f(1.0, past, past * past + sigma * sigma);
    let column = weight * in.strength;
    var wisps = 1.0;
    let projected = projectedDetail();
    let detail = projected * in.detail.y * smoothstep(detailThreshold, 0.022, column * projected * projected);
    if (!coarse && detail > 0.0) {
      // March along the viewing ray on either side of its closest point to the core.
      let ray = normalize(in.toCenter + in.offset);
      let along = -dot(in.offset, ray);
      let closest = in.offset + along * ray;
      let halfChord = sqrt(max(0.0, 1.0 - dot(closest, closest)));
      let p = in.seed + frequency * stretch(closest, in.flow);
      let step = frequency * stretch(halfChord * ray, in.flow);
      let mip = in.detail.x;
      let fine = in.detail.zw * smoothstep(0.01, 0.09, column * projected) * projected;

      // A profile of (1 - t²)^5.5 along the chord projects to the sixth power above.
      // Accumulate depth as well as mass so clumps behind a star leave it visible.
      let scale = -4.0 * sigma * (frame.view * vec4f(ray, 0.0)).z;
      let center = past + scale * along;
      var sampled = vec3f(0.0);
      var total = 0.0;
      for (var i = -3; i <= 3; i++) {
        let t = f32(i) / 5.0;
        let w = pow(1.0 - t * t, 5.5);
        let at = center + scale * halfChord * t;
        let mass = w * density(p + t * step, mip);
        sampled += mass * vec3f(1.0, at, at * at);
        total += w;
      }
      let cover = coverage(in.seed, closest);
      wisps = filaments(p, step, mip, fine) * mix(1.0, 0.22 + 1.56 * cover, detail);
      moments = mix(moments, sampled * mix(1.0, wisps, 0.72) / total, 0.97 * detail);
    }
    // Dust traces the clumps more closely than the diffuse gas glow.
    let emission = mix(mix(1.0, wisps, 0.83), moments.x, 0.25);
    let profile = vec4f(vec3f(emission), moments.x) * weight;
    let dustMoments = moments * (in.front.a * weight);
    return GasLight(in.behind * profile, in.front * profile, vec4f(dustMoments, 0.0));
  }
`;
