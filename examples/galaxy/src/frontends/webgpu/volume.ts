import { diskCode } from './accretion-disk';
import { FLOW_SIZE } from './gas-flow';
import { inflowCode } from './inflow';

// Estimate the light reaching nearby gas on the same one-kpc grid as the flow.
// Follow the displayed clusters so the highlights move with them between snapshots.
export function lightClouds(positions: Float32Array, ages: Float32Array, field: Float16Array) {
  if (!ages.length) return false;
  field.fill(0);
  const size = FLOW_SIZE;
  const center = (size - 1) / 2;
  for (let n = 0; n < ages.length; n++) {
    const age = ages[n];
    if (age >= 30) continue;
    // Light escapes as the cluster clears its dust, then fades with age in Myr.
    const t = Math.min(age / 4, 1);
    const light = t * t * (3 - 2 * t) * (1 - age / 30) ** 2;
    const x = positions[3 * n] + center;
    const y = positions[3 * n + 1] + center;
    const z = positions[3 * n + 2] + center;
    // Match the two-kpc smoothing kernel used for the gas.
    for (let k = Math.max(0, Math.floor(z) - 1); k < size && k < z + 2; k++) {
      const dz = (k - z) ** 2;
      for (let j = Math.max(0, Math.floor(y) - 1); j < size && j < y + 2; j++) {
        const yz = (j - y) ** 2 + dz;
        for (let i = Math.max(0, Math.floor(x) - 1); i < size && i < x + 2; i++) {
          const u = 1 - 0.25 * ((i - x) ** 2 + yz);
          if (u > 0) field[(k * size + j) * size + i] += light * u * u * u;
        }
      }
    }
  }
  return true;
}

const haloSampling = /* wgsl */ `
  const haloRadius = 8.0;

  fn starlight() -> f32 {
    return smoothstep(0.0, 165.0, frame.stars);
  }

  // Use the stellar population count to ease in contrast as the disk fills.
  fn diskCoverage() -> f32 {
    return smoothstep(210.0, 840.0, frame.stars);
  }
`;

// Cache the broad cloud shapes and their lighting independently of the viewing direction.
export const haloCode = /* wgsl */ `
  @group(0) @binding(1) var clouds: texture_3d<f32>;
  @group(0) @binding(2) var repeating: sampler;
  @group(0) @binding(3) var gasMap: texture_3d<f32>;
  @group(0) @binding(4) var output: texture_storage_3d<rgba16float, write>;
  @group(0) @binding(5) var youngStars: texture_3d<f32>;
  @group(0) @binding(6) var incident: texture_3d<f32>;

  ${haloSampling}

  // The grid is fixed in world space, one kpc per texel. Only the cloud texture repeats.
  fn gridUV(p: vec3f) -> vec3f {
    let size = f32(textureDimensions(gasMap).x);
    let uvw = clamp(p + size * 0.5, vec3f(0.5), vec3f(size - 0.5));
    return uvw / size;
  }

  fn fluid(p: vec3f) -> vec4f {
    return textureSampleLevel(gasMap, repeating, gridUV(p), 0.0);
  }

  fn stellarLight(p: vec3f) -> f32 {
    return textureSampleLevel(youngStars, repeating, gridUV(p), 0.0).r;
  }

  // Crossfade two 16 Myr traces so neither the banks nor the wisps snap at a reset.
  fn traces() -> vec3f {
    let age = fract(frame.elapsed / 16.0 + vec2f(0.0, 0.5)) * 16.0;
    return vec3f(age, smoothstep(0.0, 8.0, abs(age.x - 8.0)));
  }

  fn bank(q: vec3f) -> f32 {
    let tex = textureSampleLevel(clouds, repeating, q, 1.1).rg;
    return 0.57 * tex.g + 0.43 * smoothstep(0.0, 0.075, tex.r);
  }

  // Follow the gas back with a midpoint step. A second sample toward the light
  // tells us which faces of a bank catch the light.
  fn cloudShape(p: vec3f, velocity: vec3f, radial: vec3f, age: f32) -> vec2f {
    let drift = fluid(p - 0.5 * age * velocity).xyz;
    let source = p - age * drift;
    let q = source * 0.04 + vec3f(0.19, 0.32, 0.75);
    return vec2f(bank(q), bank(q - 0.018 * radial));
  }

  @compute @workgroup_size(4, 4, 4)
  fn shapeHalo(@builtin(global_invocation_id) cell: vec3u) {
    let uvw = (vec3f(cell) + 0.5) / vec3f(textureDimensions(output)) * 2.0 - 1.0;
    let s = length(uvw);
    if (s >= 1.0) {
      textureStore(output, cell, vec4f(0));
      return;
    }
    // Concentrate texels near the galaxy. The ray pass inverts this mapping.
    let offset = haloRadius * uvw / (3.0 - 2.0 * s);
    let r = length(offset);
    let p = frame.origin + offset;
    let gas = fluid(p);
    if (gas.w <= 0.0) {
      textureStore(output, cell, vec4f(0));
      return;
    }

    // Centered differences give the log density gradient and velocity divergence.
    // Converging streams have negative divergence.
    let dx = fluid(p + vec3f(0.7, 0, 0)) - fluid(p - vec3f(0.7, 0, 0));
    let dy = fluid(p + vec3f(0, 0.7, 0)) - fluid(p - vec3f(0, 0.7, 0));
    let dz = fluid(p + vec3f(0, 0, 0.7)) - fluid(p - vec3f(0, 0, 0.7));
    let gradient = vec3f(dx.w, dy.w, dz.w) / 1.4;
    let compression = smoothstep(0.0, 0.10, -(dx.x + dy.y + dz.z) / 1.4);
    let contrast = smoothstep(0.4, 2.5, length(gradient));
    // A cloud's lit face stays in world space as the camera changes targets.
    let radiation = textureSampleLevel(incident, repeating, gridUV(p), 0.0);
    let local = stellarLight(p);
    var radial = -radiation.xyz;
    if (local > 0.0) {
      let span = vec3f(0.5, 0.0, 0.0);
      let slope = vec3f(
        stellarLight(p - span.xyz) - stellarLight(p + span.xyz),
        stellarLight(p - span.yxz) - stellarLight(p + span.yxz),
        stellarLight(p - span.yzx) - stellarLight(p + span.yzx)
      );
      radial += (1.0 - radiation.w) * slope * inverseSqrt(0.01 + dot(slope, slope));
    }
    let age = traces();
    let a = cloudShape(p, gas.xyz, radial, age.x);
    let b = cloudShape(p, gas.xyz, radial, age.y);
    let tex = mix(a, b, age.z);

    let body = smoothstep(0.13, 0.43, tex.x);
    let slope = body - smoothstep(0.13, 0.43, tex.y);
    let lit = max(0.0, slope);
    let haze = (1.0 - smoothstep(2.5, haloRadius, r)) / (1.0 + 0.19 * r * r);
    // Converging streams develop texture. Dense gas keeps it as the flow settles.
    let activity = max(radiation.w, max(compression, smoothstep(4.5, 7.0, gas.w)));
    let dense = smoothstep(0.36, 3.2, gas.w);
    let depth = activity * dense * haze * (0.6 + body);
    let light = 8.4 * (0.22 + 0.28 * compression + 0.40 * contrast);
    let rim = smoothstep(0.08, 1.15, dot(gradient, radial)) + 0.21 * compression;
    let bankLight = body - 0.46 + 0.6 * lit + 0.15 * min(0.0, slope);
    let folds = 0.29 + 0.74 * body + 1.8 * lit;
    let edges = (0.21 + rim) * lit;
    var glow = light * depth * vec3f(bankLight, folds, edges);

    // Thin gas catches starlight on broad cloud tops as the fine folds fade out.
    let diffuse = (1.0 - dense) * gas.w / (0.6 + gas.w);
    glow.x += 3.0 * starlight() * haze * diffuse * max(0.0, bankLight);

    // Keep broad blue folds in shade and reserve warm edges for gas near young stars.
    let shade = starlight() / (1.0 + 0.7 * local + 2.0 * radiation.w);
    glow *= 1.0 - shade * vec3f(0.56, 0.50, 0.94);
    // Advect the fine structure once per volume cell along the measured velocity.
    let fineA = textureSampleLevel(clouds, repeating, 0.108 * (p - age.x * gas.xyz), 0.6).g;
    let fineB = textureSampleLevel(clouds, repeating, 0.108 * (p - age.y * gas.xyz), 0.6).g;
    let wisps = mix(fineA, fineB, age.z);
    glow *= vec3f(1.0, wisps - 0.26, 0.74 + 1.2 * wisps);
    textureStore(output, cell, vec4f(glow, depth));
  }
`;

// Draw the diffuse halo and central inflow in one pass.
export const volumeCode = /* wgsl */ `
  @group(1) @binding(1) var clouds: texture_3d<f32>;
  @group(1) @binding(2) var repeating: sampler;
  @group(1) @binding(3) var halo: texture_3d<f32>;
  @group(1) @binding(4) var sight: texture_3d<f32>;
  @group(1) @binding(6) var linear: sampler;

  ${haloSampling}
  ${diskCode}
  ${inflowCode}

  fn haloLight(pixel: vec2f) -> vec4f {
    let uv = (pixel - 0.5 * frame.viewport) * vec2f(1.0, -1.0) / frame.scale;
    let ray = normalize((vec4f(uv, -1.0, 0.0) * frame.view).xyz);
    let eye = (vec4f(0.0, 0.0, frame.distance, 0.0) * frame.view).xyz;

    // Clip the ray to the halo and start at the eye if it's already inside.
    let closest = -dot(eye, ray);
    let mid = eye + ray * closest;
    let impact = length(mid);
    if (impact >= haloRadius) { return vec4f(0.0); }
    let halfChord = sqrt(haloRadius * haloRadius - impact * impact);

    let close = 1.0 - smoothstep(1.5, 9.0, frame.distance);
    var sum = vec3f(0.0);
    var through = 1.0;
    var litColumn = 0.0;

    // Take smaller steps in the bright center. The derivative of the cubic
    // gives each sample its length along the ray.
    const steps = 64;
    for (var i = 0; i < steps; i++) {
      let u = (f32(i) + 0.5) * (2.0 / f32(steps)) - 1.0;
      let t = halfChord * u * (0.55 + 0.45 * u * u);
      if (t < -closest) { continue; }
      let step = halfChord * (0.55 + 1.35 * u * u) * (2.0 / f32(steps));
      let offset = mid + ray * t;
      let uvw = 1.5 * offset / (haloRadius + 2.0 * length(offset)) + 0.5;
      let gas = textureSampleLevel(halo, repeating, uvw, 0.0);

      // Attenuate the light to the middle of the step, then continue to its far side.
      let ds = step * smoothstep(0.0, 1.5 - 0.7 * close, closest + t);
      let halfStep = exp(-0.5 * gas.w * ds);
      sum += through * ds * halfStep * gas.xyz;
      through *= halfStep * halfStep;

      // Keep the glow of distant banks even where a nearer face is in shadow.
      litColumn += ds * max(0.0, gas.x);
    }

    // Limit the contrast of overlapping wisps as the eye enters the gas.
    let folds = sum.y / (1.0 + abs(sum.y));
    let blue = max(0.0, mix(sum.x, 0.4 * sum.x + 1.6 * folds, close));
    let glint = vec3f(0.08, 0.34, 0.76) * blue + vec3f(1.7, 1.0, 0.34) * sum.z;
    // Accumulate the lit faces along the ray before picking out broad cloud tops.
    let crest = 0.47 * smoothstep(0.20, 0.39, sum.z);
    let relief = crest + 1.355 * sum.y + (0.72 * sum.x - 0.44 * (1.0 - through));

    // Let deeper gas fill the shadows while the disk forms.
    let face = max(0.0, sum.x);
    let silver = vec3f(1.0, 0.96, 0.88) * (0.6 * crest + face / (face + 2.0));
    let cover = litColumn / (litColumn + 6.0);
    let highlights = mix(silver, glint, starlight());
    let contrast = mix(starlight(), diskCoverage(), 0.8);
    let shade = mix(cover, max(-0.75, relief), contrast);
    let distant = vec4f(highlights, shade) * smoothstep(0.0, 1.65, impact);

    // Compress the combined relief so the near faces keep their shadows in bright gas.
    let detail = 4.0 * sum.y + 0.4 * sum.x - 0.56 * (1.0 - through);
    let nearRelief = detail / (1.0 + abs(detail));
    let nearby = vec4f(0.35 * highlights, mix(cover, 1.12 * nearRelief, 0.78 + 0.22 * contrast));
    let fade = smoothstep(0.0, 1.0, frame.halo);
    return mix(distant, nearby, close) * (0.76 * fade);
  }

  struct Volume {
    @location(0) inflow: vec4f,
    @location(1) halo: vec4f,
  };

  @fragment
  fn fragmentMain(@builtin(position) pixel: vec4f) -> Volume {
    let center = pixel.xy * 2.0 * frame.pixel;
    var out: Volume;
    if (frame.heat > 0.0) {
      out.inflow = inflowLight(center, floor(pixel.xy));
      // Attenuate each disk at its own depth before blending overlapping flows.
      // The disk is already tone mapped, so soften extinction in display space.
      if (frame.inside > 0.0) {
        let uvw = sightline(center / frame.viewport, max(0.0, -frame.holeZ * frame.lensDepth));
        let column = textureSampleLevel(sight, linear, uvw, 0.0).a;
        let through = mix(vec3f(1.0), exp(-0.24 * dustDepth(column, 1.5)), frame.inside);
        out.inflow *= vec4f(through, luminance(through));
      }
    }
    if (frame.halo > 0.0 && all(pixel.xy < frame.haloSize)) {
      out.halo = haloLight(pixel.xy / frame.haloSize * frame.viewport);
    }
    return out;
  }
`;
