// A particle represents a stellar population. These samples describe its light only.
// Use the sprite key throughout so that zoom, table moves and the frame rate never reseed it.
// Dispersal of stellar structure, Gieles et al. (2008). https://arxiv.org/abs/0809.2295
// Embedded lifetime, Ramambason et al. (2025). https://arxiv.org/abs/2507.01508
// Hierarchical birth sites, Krumholz et al. (2019). https://arxiv.org/abs/1812.01615
// Age gradients in Orion and NGC 2024, Getman et al. (2014). https://arxiv.org/abs/1403.2742
export const starlightCode = /* wgsl */ `
  // The light meter and both stellar passes use this reference diameter in kpc.
  const starDiameter = 0.15;

  // The birth pattern dissolves into the field over about 100 Myr, Gieles et al. 2008.
  fn associationRadius(radius: f32, age: f32) -> f32 {
    return radius * (1.0 - smoothstep(10.0, 100.0, age));
  }

  // Three independent uniforms per axis give a bell-shaped profile with unit dispersion.
  fn motion(key: u32) -> vec3f {
    return 2.0 * (scatter(key) + scatter(key ^ 0xa7bc391du) + scatter(key ^ 0x39ed203bu));
  }

  fn orbitalShear(at: u32, key: u32) -> vec3f {
    let along = (roll(key, 0x27d4eb2fu) - 0.5) * sqrt(12.0);
    return along * vec3f(drifts[at], drifts[at + 1u], drifts[at + 2u]);
  }

  // The exposed phase starts within a few Myr, Ramambason et al. 2025 (PHANGS-JWST).
  // Nearby sites share some of their obscuring gas. The offsets below spread the
  // emergence of their light over the first few Myr without changing the model age.
  fn clearingTime(group: u32) -> f32 {
    return 2.0 * roll(group, 0xa511e9b3u);
  }

  fn transmission(group: u32, site: u32, key: u32, age: f32) -> f32 {
    let delay = clearingTime(group) + 1.6 * roll(site, 0xe247b23du) + 1.8 * roll(key, 0x213c735fu);
    return smoothstep(delay, delay + 1.0 + roll(key, 0x912cd13bu), age);
  }

  // Both levels of detail sample the same birth sites. Slow members stay together
  // longer while the rest spread with age and stretch along the population's orbit.
  fn stellarOffset(i: u32, group: u32, site: u32, key: u32) -> vec3f {
    let radius = associationRadius(birthRadii[i], ages[i]);
    let pocket = min(0.16 * radius, 0.08) * (scatter(site) + 0.32 * scatter(key));
    // The mean square of this multiplier is about one, matching the diffuse field.
    let speed = roll(key, 0x74a65b23u);
    let spread = 0.08 + 2.1 * speed * speed;
    let travel = motion(key ^ 0xd26371acu) * sizes[i] + orbitalShear(3u * i, key);
    return radius * scatter(group) + pocket + spread * travel;
  }

  // Fade between one, four and sixteen samples per association as it resolves. Each level
  // shares the same luminosity. Keep all samples while their clouds are clearing.
  fn lightShare(member: u32, pixels: f32, age: f32) -> f32 {
    let young = 1.0 - smoothstep(4.0, 16.0, age);
    let four = max(young, smoothstep(2.0, 6.0, pixels));
    let sixteen = max(young, smoothstep(12.0, 24.0, pixels));
    // Cubic weights favor a few bright stars. The first 16 cubes sum to 136 squared.
    let rank = 16.0 - f32(member);
    let coarse = max(4.0 - f32(member), 0.0);
    let fine = rank * rank * rank / (136.0 * 136.0);
    let medium = coarse * coarse * coarse / 100.0;
    let single = select(0.0, 1.0, member == 0u);
    return 0.25 * (single * (1.0 - four) + medium * (four - sixteen) + fine * sixteen);
  }

  // The dispersed population contributes a smooth field between resolved stars.
  fn fieldShare(age: f32, depth: f32) -> f32 {
    return frame.diffuse * smoothstep(4.0, 65.0, age) * smoothstep(0.3, 1.5, depth);
  }

  struct Field {
    @builtin(position) position: vec4f,
    @location(0) corner: vec2f,
    @location(1) @interpolate(flat) radiance: vec3f,
    @location(2) @interpolate(flat) depth: vec2f,
    @location(3) uv: vec2f,
  };

  // Compress the increase in brightness over the last few parsecs.
  fn nuclearGain(view: vec3f) -> f32 {
    let across = starDiameter * frame.scale / (-view.z * 2.0 * frame.pixel);
    return min(across, 16.0 * sqrt(1.0 + 1.4 / (length(view) + 0.015)));
  }

  @vertex
  fn fieldVertex(@builtin(vertex_index) index: u32, @builtin(instance_index) i: u32) -> Field {
    var out: Field;
    let at = 3u * i;
    let center = vec3f(positions[at], positions[at + 1u], positions[at + 2u]);
    let view = frame.view * vec4f(center, 1.0);
    let share = fieldShare(ages[i], -view.z) * (1.0 - nearbyShare(i));
    if (share == 0.0) { return out; }
    // Match the dispersion and orbital shear of the individual samples.
    let birth = associationRadius(birthRadii[i], ages[i]);
    let spread2 = sizes[i] * sizes[i] + birth * birth / 12.0;
    let drift = (frame.view * vec4f(drifts[at], drifts[at + 1u], drifts[at + 2u], 0.0)).xyz;
    let sigma = max(sqrt(spread2), -view.z * 6.0 * frame.pixel / frame.scale);
    let major = sqrt(sigma * sigma + dot(drift.xy, drift.xy));
    let corner = cornerOf(index);
    let offset = corner * sigma + drift.xy * dot(drift.xy, corner) / (sigma + major);
    // (1 - r²)³ has unit dispersion at radius √10 and integrates to π/4 on the unit disk.
    let clip = frame.projection * vec4f(view.xy + sqrt(10.0) * offset, view.z, 1.0);
    let tint = vec3f(lights[at], lights[at + 1u], lights[at + 2u]);
    out.position = clip;
    out.depth = vec2f(-view.z, sqrt(spread2 + drift.z * drift.z));
    out.uv = clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
    out.corner = corner;
    out.radiance = tint * share * (starDiameter * starDiameter * 4.0) / (10.0 * 3.141593 * sigma * major);
    return out;
  }

  @fragment
  fn fieldFragment(in: Field) -> @location(0) vec4f {
    let u = 1.0 - dot(in.corner, in.corner);
    if (u <= 0.0) { discard; }
    let transmitted = throughDust(in.uv, in.depth.x, in.depth.y);
    return vec4f(in.radiance * (u * u * u) * transmitted, 0.0);
  }

  // Retain the original bright points while the camera resolves fainter neighbors.
  fn nearbyShare(i: u32) -> f32 {
    return 0.8 * frame.nuclearDetail * populations[2u * u32(frame.stars) + i];
  }

  // Let a compact cluster glow as it resolves, then return its light to the
  // individual stars when the camera gets close enough to see between them.
  fn nuclearGlowShare(i: u32, radius: f32) -> f32 {
    let bound = populations[u32(frame.stars) + i];
    return 0.16 * bound * smoothstep(10.0, 40.0, ages[i]) * smoothstep(0.8, 2.5, radius)
      * (1.0 - smoothstep(12.0, 32.0, radius));
  }

  // Keep complementary Bayer patterns anchored to each stellar population.
  // Neighboring blocks trade light as the eye moves and the stars twinkle.
  fn nuclearGlow(delta: vec2f, radius: f32, seed: vec3f, depth: f32) -> f32 {
    let halo = exp(-0.5 * dot(delta, delta) / (radius * radius));
    let threshold = dither(delta + floor(4.0 * seed.xy));
    let grain = floor(3.0 * halo + threshold);
    let inverse = floor(3.0 * halo + 1.0 - threshold);
    let fleck = scatter(pack2x16float(floor(delta * 0.5)) ^ bitcast<u32>(seed.z));
    let zoom = log(frame.projection[1].y / depth) + frame.shimmerLag;
    let eye = (vec4f(0.0, 0.0, 1.0, 0.0) * frame.view).xyz;
    let lens = (7.0 + 3.0 * fleck.x) * zoom + 16.0 * dot(eye, fleck);
    let t = frame.viewTime * (4.0 + 2.0 * fleck.x);
    let phase = sin(t + 6.283185 * fleck.y + lens);
    let pattern = mix(grain, inverse, smoothstep(-0.25, 0.85, phase)) / 3.0;
    let stagger = 1.570796 * (delta.x + 2.0 * delta.y);
    let shimmer = 0.6 * sin(1.83 * t + 6.283185 * fleck.z - lens + stagger);
    return mix(halo, pattern * (1.0 + (1.0 - halo * halo) * shimmer), 0.91);
  }

  // The sum of the first n cubes is the square of the nth triangular number.
  fn sampleWeight(leaf: u32, count: u32) -> f32 {
    let rank = max(f32(count) - f32(leaf), 0.0);
    let sum = 0.5 * f32(count) * f32(count + 1u);
    return rank * rank * rank / (sum * sum);
  }

  fn starlight(tint: vec3f, key: u32, share: f32) -> vec3f {
    let bright = max(luminance(tint), 1e-12);
    let hue = clamp(2.5 + 0.5 * log2(share * 64.0), 1.0, 4.0);
    let warmth = 0.4 * roll(key, 0xc2b2ae35u) - 0.2;
    let color = max(mix(vec3f(1.0), tint / bright, hue) * vec3f(1.0 + warmth, 1.0, 1.0 - warmth), vec3f(0.05));
    return share * bright * color / luminance(color);
  }

  // Two slow rhythms per star. Use the unsnapped sightline so a camera turn
  // shifts their phases smoothly, even while the star stays in one block.
  fn twinkle(key: u32, ray: vec2f) -> f32 {
    let seed = scatter(key ^ 0x5bd1e995u);
    let phase = 6.283185 * seed.z;
    let angle = 28.0 * dot(ray, seed.xy);
    let t = frame.viewTime * (2.4 + 2.0 * seed.x);
    return 1.0 + 0.09 * sin(t + phase + angle) + 0.055 * sin(2.3 * t + 2.0 * phase - angle);
  }

  // Exaggerate the radius of a bright sample up to 0.08 pc. Soften the
  // closest passes and resolve a surface only as it spans a pixel block.
  fn stellarRadius(distance: f32, light: f32) -> f32 {
    let radius = 0.00008 * sqrt(light / (light + 4.0));
    let depth = sqrt(distance * distance + 0.01 * 0.01);
    let blocks = radius * frame.scale / (2.0 * frame.pixel * depth);
    return blocks * smoothstep(0.2, 0.6, blocks);
  }

  // Dither the surface in the star's own blocks so the pattern travels with it.
  fn resolvedStar(delta: vec2f, radius: f32, tint: vec3f, spike: f32, seed: vec3f) -> vec3f {
    let r = length(delta);
    let white = vec3f(luminance(tint));
    let rim = max(0.05 * white, mix(white, tint, 2.2));
    let threshold = dither(delta);
    let level = floor(4.0 * smoothstep(0.0, radius + 0.5, r) + threshold);
    var disk = mix(mix(tint, white, 0.55), 0.14 * rim, level * 0.25);
    // A flyby resolves mottling on the visible hemisphere and a darker limb.
    if (radius > 8.0 && r < radius) {
      let xy = delta * vec2f(1.0, -1.0) / radius;
      let z = sqrt(max(0.0, 1.0 - dot(xy, xy)));
      let normal = (vec4f(xy, z, 0.0) * frame.view).xyz;
      let mip = log2(0.55 * f32(textureDimensions(clouds).x) / radius);
      let grain = textureSampleLevel(clouds, repeating, seed + 0.55 * normal, mip).g;
      disk *= mix(1.0, (0.5 + 0.5 * z) * (0.86 + 0.56 * grain), smoothstep(8.0, 28.0, radius));
    }
    let gap = max(r - radius, 0.0);
    let halo = floor(4.0 * exp2(-3.5 * gap / (radius + 0.5)) + threshold);
    let ray = floor(4.0 * max(1.0 - gap / (radius + 3.0), 0.0));
    let glow = rim * (0.025 * halo + 0.055 * ray * spike);
    return mix(disk, glow, smoothstep(0.0, 1.0, gap));
  }
`;
