// A particle represents a stellar population. These samples describe its light only.
// Use the sprite key throughout so that zoom, table moves and the frame rate never reseed it.
export const starlightCode = /* wgsl */ `
  // Four associations share the parent gas kernel. Each has its own cloud of ionized gas.
  // The birth pattern dissolves into the field over about 100 Myr, Gieles et al. 2008.
  fn association(key: u32, radius: f32, age: f32) -> vec3f {
    return scatter(key) * radius * (1.0 - smoothstep(10.0, 100.0, age));
  }

  // Three independent uniforms per axis give a bell-shaped profile with unit dispersion.
  fn motion(key: u32) -> vec3f {
    return 2.0 * (scatter(key) + scatter(key ^ 0xa7bc391du) + scatter(key ^ 0x39ed203bu));
  }

  // The exposed phase starts within a few Myr, Ramambason et al. 2025 (PHANGS-JWST).
  // Part of the clearing time is shared by the association and part varies within it.
  fn transmission(group: u32, key: u32, age: f32) -> f32 {
    let delay = 2.0 * roll(group, 0xa511e9b3u) + roll(key, 0x213c735fu);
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

  fn starlight(tint: vec3f, key: u32, share: f32) -> vec3f {
    let bright = max(luminance(tint), 1e-12);
    let hue = clamp(2.5 + 0.5 * log2(share * 64.0), 1.0, 4.0);
    let warmth = 0.4 * roll(key, 0xc2b2ae35u) - 0.2;
    let color = max(mix(vec3f(1.0), tint / bright, hue) * vec3f(1.0 + warmth, 1.0, 1.0 - warmth), vec3f(0.05));
    return share * bright * color / luminance(color);
  }
`;
