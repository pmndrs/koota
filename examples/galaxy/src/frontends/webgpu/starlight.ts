// A particle represents a stellar population. These samples describe its light only.
// Use the sprite key throughout so that zoom, table moves and the frame rate never reseed it.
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

  // The exposed phase starts within a few Myr, Ramambason et al. 2025 (PHANGS-JWST).
  // Part of the clearing time is shared by the association and part varies within it.
  fn clearingTime(group: u32) -> f32 {
    return 2.0 * roll(group, 0xa511e9b3u);
  }

  fn transmission(group: u32, key: u32, age: f32) -> f32 {
    let delay = clearingTime(group) + roll(key, 0x213c735fu);
    return smoothstep(delay, delay + 1.0, age);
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

  @vertex
  fn fieldVertex(@builtin(vertex_index) index: u32, @builtin(instance_index) i: u32) -> Field {
    var out: Field;
    let at = 3u * i;
    let center = vec3f(positions[at], positions[at + 1u], positions[at + 2u]);
    let view = frame.view * vec4f(center, 1.0);
    let share = fieldShare(ages[i], -view.z);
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

  // Only a pass within 30 pc reveals a surface. Exaggerate the radius of
  // a stellar sample up to 0.14 pc, then project it in two-pixel blocks.
  fn stellarRadius(distance: f32, light: f32) -> f32 {
    let flyby = 1.0 - smoothstep(0.01, 0.03, distance);
    let radius = 0.00014 * sqrt(light / (light + 6.0));
    return flyby * radius * frame.scale / (2.0 * frame.pixel * distance);
  }

  // Dither the surface in the star's own blocks so the pattern travels with it.
  fn resolvedStar(delta: vec2f, radius: f32, tint: vec3f, spike: f32, seed: vec3f) -> vec3f {
    let r = length(delta);
    let white = vec3f(luminance(tint));
    let rim = max(0.05 * white, mix(white, tint, 2.2));
    let threshold = dither(delta);
    let level = floor(4.0 * smoothstep(0.0, radius + 0.5, r) + threshold);
    var disk = mix(mix(tint, white, 0.55), 0.32 * rim, level * 0.25);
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
