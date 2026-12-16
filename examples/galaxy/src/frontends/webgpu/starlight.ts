// Sum the light of these populations before shading their shared profile.
export const CLUSTER_BATCH_SIZE = 32;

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

  // Compress the increase in brightness over the last few parsecs equally
  // for the cluster's resolved points and its unresolved light.
  fn nuclearGain(view: vec3f) -> f32 {
    let across = starDiameter * frame.scale / (-view.z * 2.0 * frame.pixel);
    return min(across, 16.0 * sqrt(1.0 + 1.4 / (length(view) + 0.015)));
  }

  // Project the median half-light radius in kpc (Neumayer et al. 2020, §5.1).
  const clusterRadius = 0.0033;
  fn clusterBlocks() -> f32 {
    return clusterRadius * frame.scale / (2.0 * frame.pixel * frame.lensDepth);
  }

  // Keep the unresolved light in the field until the stars separate.
  fn clusterGlow(blocks: f32) -> f32 {
    return 0.36 * (1.0 - smoothstep(18.0, 36.0, blocks));
  }

  fn clusterField(index: u32, batch: u32) -> Field {
    var out: Field;
    let blocks = clusterBlocks();
    let share = frame.clusterShare * clusterGlow(blocks);
    if (share <= 0.0) { return out; }
    var tint = vec3f(0.0);
    let first = batch * ${CLUSTER_BATCH_SIZE}u;
    let end = min(first + ${CLUSTER_BATCH_SIZE}u, u32(frame.nuclearPopulations));
    for (var row = first; row < end; row++) {
      let i = u32(orbits[u32(frame.stars) + 5u * row]);
      let at = 3u * i;
      tint += vec3f(lights[at], lights[at + 1u], lights[at + 2u]) * nuclearShare(i, ages[i]);
    }
    // The field kernel encloses half its light at 0.4 of its outer radius.
    let center = vec3f(frame.holeX, frame.holeY, frame.holeZ) * frame.lensDepth;
    let corner = cornerOf(index);
    let clip = frame.projection * vec4f(center + vec3f(corner * (2.5 * clusterRadius), 0.0), 1.0);
    let gain = nuclearGain(center) / (2.5 * blocks);
    out.position = clip;
    out.depth = vec2f(-center.z, clusterRadius);
    out.uv = clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
    out.corner = corner;
    out.radiance = tint * share * gain * gain * (4.0 / 3.141593);
    return out;
  }

  @vertex
  fn fieldVertex(@builtin(vertex_index) index: u32, @builtin(instance_index) i: u32) -> Field {
    if (i >= u32(frame.stars)) { return clusterField(index, i - u32(frame.stars)); }
    var out: Field;
    let at = 3u * i;
    let center = vec3f(positions[at], positions[at + 1u], positions[at + 2u]);
    let view = frame.view * vec4f(center, 1.0);
    let share = fieldShare(ages[i], -view.z) * (1.0 - nuclearShare(i, ages[i]));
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

  // Keep young stars with their H II regions until the gas clears. Fade the
  // stellar field and its points by the same fraction that goes to the nucleus.
  fn nuclearShare(i: u32, age: f32) -> f32 {
    if (frame.nuclearDetail <= 0.0) { return 0.0; }
    return frame.nuclearDetail * smoothstep(10.0, 40.0, age) * orbits[i];
  }

  // The sum of the first n cubes is the square of the nth triangular number.
  fn sampleWeight(leaf: u32, count: u32) -> f32 {
    let rank = max(f32(count) - f32(leaf), 0.0);
    let sum = 0.5 * f32(count) * f32(count + 1u);
    return rank * rank * rank / (sum * sum);
  }

  fn circle(axis: vec3f, angle: f32) -> vec3f {
    let across = normalize(cross(axis, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(axis.x) > 0.7)));
    return cos(angle) * across + sin(angle) * cross(axis, across);
  }

  // Dehnen (1993) https://doi.org/10.1093/mnras/265.1.250
  // We choose γ = 1.5, giving M(<r)/M = (r/(r+a))^1.5. Draw the inner 98% to
  // keep the tail within the nuclear disk and slow the fastest turns for playback.
  fn clusterPoint(key: u32) -> vec3f {
    let q = pow(0.98 * roll(key, 0x7feb352du), 2.0 / 3.0);
    let radius = max(frame.cusp, 0.0025 * q / (1.0 - q));
    let angle = 6.283185 * roll(key, 0x68bc21ebu) + frame.clusterPhase * 2.0 * (1.0 - q);
    return radius * circle(normalize(motion(key)), angle);
  }

  // Spread the cluster along its orbital plane. Nearby orbits shear at the
  // circular speed at birth. Compress turns faster than one per Myr for playback.
  fn orbitPoint(orbit: vec4f, cluster: u32, star: u32, age: f32) -> vec3f {
    let radius = length(orbit.xyz);
    let axis = orbit.xyz / radius;
    let spread = motion(star);
    let wide = radius * exp(0.5 * spread.x);
    var turning = orbit.w * radius / wide;
    if (turning > 6.283185) { turning = 6.283185 * (1.0 + log(turning / 6.283185)); }
    let angle = 6.283185 * roll(cluster, 0x68bc21ebu) + 0.5 * spread.z + turning * age;
    return wide * (circle(axis, angle) + 0.1 * spread.y * axis);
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
