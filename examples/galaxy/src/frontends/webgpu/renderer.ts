import { MAX_DARK_MATTER_COUNT, MAX_GAS_COUNT } from '../../halo/config';
import type { Camera } from './camera';
import { countGridSize, darkMatterCode, densityColorCode, haloBlend } from './dark-matter';
import { createDustTextures } from './dust';
import { gasCloudCode } from './gas-clouds';
import { FLOW_LENGTH, FLOW_SIZE } from './gas-flow';
import { createInterior, interiorCode } from './interstellar-gas';
import { createDiskPasses, createLens, type Lens, placeLens } from './lens';
import { createShading, NEBULA_DIAMETER } from './shading';
import { starlightCode } from './starlight';
import { haloCode, lightClouds, volumeCode } from './volume';

// What every shader sees each frame: the camera's matrices, the canvas size in pixels, how many
// pixels a kiloparsec spans one unit in front of the camera, the largest a point may grow and how
// many pixels make one of the page's, so pixel sizes look the same on any screen. Then the black
// hole: its direction from the camera, its mass as the length GM / c² in kiloparsecs, zero when
// nothing bends light, and its distance. Then how much the light is scaled before it is mapped to
// the screen, how far the camera is from what it looks at, the disk's heat, viewing time in seconds
// and gas supply. The outer flow uses the gas kernel radius, circulation, inward
// flux and its angular distribution. The halo follows displayed simulation time in Myr,
// stellar population count, a distance fade and the camera target in kpc.
// Then the inner orbit count, disk and dust radii in kpc, cloud rotation in radians,
// shimmer lag in log scale, diffuse fraction of starlight, blend into the gas volume
// and the halo's ray count along each axis. Last the black hole's spin axis, how thin its
// disk is from 0 for the swollen flow of a starved hole to 1, and its Bondi radius in kpc.
// Nuclear detail controls how many samples resolve each nearby stellar population.
// The last fields blend dark matter and track visible inflow and glare from all disks.
const frameCode = /* wgsl */ `
  struct Frame {
    projection: mat4x4f,
    view: mat4x4f,
    viewport: vec2f,
    scale: f32,
    largest: f32,
    pixel: f32,
    holeX: f32,
    holeY: f32,
    holeZ: f32,
    lensMass: f32,
    lensDepth: f32,
    exposure: f32,
    distance: f32,
    heat: f32,
    viewTime: f32,
    supply: f32,
    radius: f32,
    spin: vec3f,
    flux: f32,
    pattern: vec4f,
    phase: f32,
    elapsed: f32,
    stars: f32,
    halo: f32,
    origin: vec3f,
    orbits: f32,
    diskRadius: f32,
    dustRadius: f32,
    rotation: f32,
    shimmerLag: f32,
    diffuse: f32,
    inside: f32,
    haloSize: vec2f,
    axis: vec3f,
    thin: f32,
    influence: f32,
    samples: f32,
    nuclearDetail: f32,
    haloBlend: f32,
    hasInflow: f32,
    glare: f32,
    radiation: vec2f,
  };
  @group(0) @binding(0) var<uniform> frame: Frame;

  // Turns a direction in the galaxy's frame into one whose y runs along the hole's spin,
  // about the line where the disk crosses the galaxy's plane.
  fn toSpin(v: vec3f) -> vec3f {
    if (frame.axis.y < -0.99999) { return vec3f(v.x, -v.y, -v.z); }
    let k = cross(vec3f(-frame.axis.z, 0.0, frame.axis.x), v);
    let twice = cross(vec3f(-frame.axis.z, 0.0, frame.axis.x), k);
    return v + k + twice / max(1.0 + frame.axis.y, 1e-4);
  }

  fn fromSpin(v: vec3f) -> vec3f {
    if (frame.axis.y < -0.99999) { return vec3f(v.x, -v.y, -v.z); }
    let k = cross(vec3f(-frame.axis.z, 0.0, frame.axis.x), v);
    let twice = cross(vec3f(-frame.axis.z, 0.0, frame.axis.x), k);
    return v - k + twice / max(1.0 + frame.axis.y, 1e-4);
  }

  // Use the same angular distribution as the simulation at unresolved radii.
  fn diskIllumination(mu: f32) -> f32 {
    return frame.radiation.x + frame.radiation.y * abs(mu) * (1.0 + 2.0 * abs(mu));
  }

  // Gas and starlight each have their own pair of targets. Only gas saturates as it piles up.
  struct Light {
    @location(0) behind: vec4f,
    @location(1) front: vec4f,
  };

  // A lens bends light from far behind it by the full angle, and light that starts nearer by the
  // share of its path that lies past the lens, so the stars around it stay where they are.
  // Both paths see the full column of dust along their own line of sight.
  fn split(color: vec3f, thickness: f32, depth: f32) -> Light {
    let past = max(depth - frame.lensDepth, 0.0) / depth;
    let behind = select(0.0, past, frame.lensMass > 0.0);
    return Light(vec4f(color * behind, thickness), vec4f(color * (1.0 - behind), thickness));
  }

  // The two levels hold independent columns of diffuse and detailed gas.
  fn projectedGas(layer: texture_2d<f32>, filterGas: sampler, uv: vec2f) -> vec4f {
    return textureSampleLevel(layer, filterGas, uv, 0.0)
      + textureSampleLevel(layer, filterGas, uv, 2.0);
  }

  // Thin dust dims light in proportion to its column. Fewer overlapping layers
  // leave more gaps for light to escape through dense, unresolved clouds.
  fn dustDepth(column: f32, layers: f32) -> vec3f {
    return vec3f(0.72, 1.0, 1.4) * (layers * log(1.0 + column / layers));
  }

  // Maps exposed linear light to what a screen shows with the ACES filmic curve, as three.js does,
  // so bright light rolls off to white instead of clipping
  fn fit(v: vec3f) -> vec3f {
    let a = v * (v + 0.0245786) - 0.000090537;
    let b = v * (0.983729 * v + 0.4329510) + 0.238081;
    return a / b;
  }

  fn aces(color: vec3f) -> vec3f {
    let input = mat3x3f(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
    let output = mat3x3f(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
    return clamp(output * fit(input * color), vec3f(0.0), vec3f(1.0));
  }

  fn luminance(color: vec3f) -> f32 {
    return dot(color, vec3f(0.2126, 0.7152, 0.0722));
  }

  // Encodes linear color as sRGB
  fn encode(c: vec3f) -> vec3f {
    let low = c * 12.92;
    let high = 1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055;
    return select(high, low, c <= vec3f(0.0031308));
  }

  // The corners of a quad drawn as a strip of two triangles, from -1 to 1
  fn cornerOf(index: u32) -> vec2f {
    return vec2f(f32(index & 1u), f32(index >> 1u)) * 2.0 - 1.0;
  }

  // The screen is a grid of blocks two of the page's pixels wide, which the dither and every point
  // of light keep to. This is the block a pixel is in
  fn blockAt(pixel: vec2f) -> vec2f {
    return floor(pixel / (2.0 * frame.pixel));
  }

  // Stylized lens falloff. Both spike pairs peak on axis. Moving toward
  // the sides dims the vertical pair first, and moving up or down reverses it.
  fn diffraction(ray: vec2f) -> vec2f {
    let offset = ray * ray;
    return exp2(-4.0 * offset - 15.0 * offset.yx);
  }

  // Mixes a number into one that looks random, the PCG hash
  fn mixBits(value: u32) -> u32 {
    let state = value * 747796405u + 2891336453u;
    let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
    return (word >> 22u) ^ word;
  }

  // An offset from -0.5 to 0.5 on each axis, the same every frame for the same key
  fn scatter(key: u32) -> vec3f {
    let a = mixBits(key);
    let b = mixBits(a);
    let c = mixBits(b);
    return vec3f(f32(a), f32(b), f32(c)) / 4294967295.0 - 0.5;
  }

  // The 4 by 4 Bayer pattern is fixed to the sky or to the center of a star.
  fn dither(block: vec2f) -> f32 {
    let bayer = array(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
    let place = vec2u(vec2i(block)) & vec2u(3u);
    return (bayer[place.y * 4u + place.x] + 0.5) / 16.0;
  }

  // The block a point in clip space lands in
  fn blockOf(clip: vec4f) -> vec2f {
    return blockAt((clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5) * frame.viewport);
  }

  // A corner of the square of blocks that reaches so many blocks out from one in its middle
  fn blockCorner(middle: vec2f, corner: vec2f, reach: f32, clip: vec4f) -> vec4f {
    let pixel = (middle + 0.5 + vec2f(corner.x, -corner.y) * (reach + 0.5)) * 2.0 * frame.pixel;
    return vec4f((pixel / frame.viewport - 0.5) * vec2f(2.0, -2.0) * clip.w, clip.zw);
  }
`;

// Stars and nebulae all see the same dust column up to their depth.
// Wavelength dependence of extinction, Cardelli et al. (1989). https://doi.org/10.1086/167900
const dustCode = /* wgsl */ `
  ${interiorCode}
  @group(2) @binding(0) var dust: texture_2d<f32>;
  @group(2) @binding(1) var clouds: texture_3d<f32>;
  @group(2) @binding(2) var repeating: sampler;
  @group(2) @binding(3) var linearDust: sampler;
  @group(2) @binding(4) var sight: texture_3d<f32>;

  // How far something is past what the camera looks at, in units of sixteen kiloparsecs, which
  // keeps the numbers small enough for a half float to hold their squares
  fn pastFocus(depth: f32) -> f32 {
    return clamp((depth - frame.distance) / 16.0, -4.0, 4.0);
  }

  // The share of each color of a point's light that gets through the dust in front of it. The
  // dust texture holds for each block the optical depth of all the dust in line with it, and that
  // depth weighted by how far the dust is and by the square of that, so the dust along a line is
  // known as a bell about a mean distance. A point is dimmed by the part of the bell nearer than
  // it. Dust dims blue light more than red, Cardelli et al. 1989, so what shines through is redder
  fn throughDust(uv: vec2f, depth: f32, sigma: f32) -> vec3f {
    var local = vec3f(1.0);
    if (frame.inside > 0.0) {
      let column = textureSampleLevel(sight, linearDust, sightline(uv, depth), 0.0).a;
      local = mix(vec3f(1.0), exp(-dustDepth(column * 0.65, 1.25)), frame.inside);
    }
    let sums = projectedGas(dust, linearDust, uv);
    if (sums.x < 1e-4) {
      return local;
    }
    let mean = sums.y / sums.x;
    let spread = sqrt(max(sums.z / sums.x - mean * mean, 1e-4));
    let lower = mean - 2.0 * spread;
    let upper = mean + 2.0 * spread;
    let center = exp(-dustDepth(sums.x * smoothstep(lower, upper, pastFocus(depth)), 3.0));
    if (sigma == 0.0) { return local * center; }

    // Three-point Gaussian quadrature over the depth of a dispersed stellar population.
    let offset = sqrt(3.0) * sigma;
    let front = exp(-dustDepth(sums.x * smoothstep(lower, upper, pastFocus(depth - offset)), 3.0));
    let back = exp(-dustDepth(sums.x * smoothstep(lower, upper, pastFocus(depth + offset)), 3.0));
    return local * (front + 4.0 * center + back) / 6.0;
  }
`;

// Each particle is a quad facing the camera with its own color. The colors add up where particles
// overlap, the way light does. Gas fills a volume of a given diameter in kiloparsecs, at least a
// pixel or so across. Each stellar population has four associations
// of sixteen samples. A distant star fits in one block. On approach it resolves into a disk.
// Bright ones spill into a glare with four spikes from the mirror supports. Gas and its dust
// are drawn together first, so the dust can dim and redden stars and nebulae behind it
const pointCode = /* wgsl */ `
  ${frameCode}
  ${dustCode}
  // Size is what every particle of the layer measures across, or zero where each has its own
  struct Layer { smallest: f32, sharpness: f32, star: f32, leaves: f32, size: f32 };
  @group(1) @binding(0) var<uniform> layer: Layer;
  // Sprite columns. For stars, size is the dispersion in kpc and key is a stable seed.
  @group(1) @binding(1) var<storage, read> positions: array<f32>;
  @group(1) @binding(2) var<storage, read> lights: array<f32>;
  @group(1) @binding(3) var<storage, read> sizes: array<f32>;
  @group(1) @binding(4) var<storage, read> keys: array<f32>;
  @group(1) @binding(5) var<storage, read> drifts: array<f32>;
  @group(1) @binding(6) var<storage, read> ages: array<f32>;
  @group(1) @binding(7) var<storage, read> birthRadii: array<f32>;
  // The last binding holds dust for gas or mass, binding and local detail for stars.
  @group(1) @binding(8) var<storage, read> opacities: array<f32>;
  @group(1) @binding(8) var<storage, read> populations: array<f32>;

  struct Varyings {
    @builtin(position) position: vec4f,
    @location(0) tint: vec3f,
    @location(1) corner: vec2f,
    @location(2) depth: f32,
    @location(3) @interpolate(flat) block: vec2f,
    @location(4) @interpolate(flat) radius: f32,
    @location(5) @interpolate(flat) twinkle: f32,
    @location(6) @interpolate(flat) flare: vec4f,
    @location(7) @interpolate(flat) cloud: vec4f,
    @location(8) @interpolate(flat) clearing: vec4f,
    @location(9) @interpolate(flat) parent: vec4f,
    @location(10) @interpolate(flat) toCloud: vec4f,
    @location(11) @interpolate(flat) front: vec4f,
    @location(12) @interpolate(flat) glowRadius: f32,
  };

  // A corner of a particle's quad, as wide as wanted in pixels but no smaller than the smallest
  // nor larger than the largest, and the share of its light it keeps. A particle keeps the same
  // brightness per pixel at any distance, as anything wide does. One too small to draw spreads its
  // light over the smallest square instead, so it keeps the light it sends and fades as the square
  // of its distance, as a point does
  struct Placed { position: vec4f, kept: f32 };

  fn placeQuad(clip: vec4f, corner: vec2f, wanted: f32, smallest: f32) -> Placed {
    let pixels = clamp(wanted, smallest * frame.pixel, frame.largest * frame.pixel);
    let spread = min(1.0, wanted / pixels);
    return Placed(vec4f(clip.xy + corner * pixels / frame.viewport * clip.w, clip.zw), spread * spread);
  }

  // Stable keys for the four associations in each stellar population.
  fn quarterKey(key: u32, quarter: u32) -> u32 {
    return mixBits(key ^ ((quarter + 1u) * 2654435769u));
  }

  // A number from 0 to 1, the same every frame for the same key and salt
  fn roll(key: u32, salt: u32) -> f32 {
    return f32(mixBits(key ^ salt)) / 4294967295.0;
  }

  ${starlightCode}

  // Project every stellar sample from its own position and spread its light over the disk.
  fn placeStar(view: vec3f, clip: vec4f, light: vec3f, key: u32, corner: vec2f, disk: f32) -> Varyings {
    var out: Varyings;
    out.depth = clip.w;
    let uv = clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
    out.block = blockAt(uv * frame.viewport);
    let distance = length(view);
    out.radius = stellarRadius(distance, luminance(light));
    out.tint = light * throughDust(uv, out.depth, 0.0) / (1.0 + 0.45 * out.radius * out.radius);
    out.cloud = vec4f(scatter(key), 0.0);
    // Measure the direction to each star even when it is off the optical axis.
    let ray = view.xy / distance;
    out.twinkle = twinkle(key, ray);
    // Keep distant associations bright but tighten their glare inside the nucleus.
    let spread = 1.0 - 0.85 * frame.nuclearDetail * smoothstep(0.045, 0.18, distance);
    let lit = luminance(out.tint) * frame.exposure;
    // Broaden bright disk points by one block until their own surfaces resolve.
    let broad = disk * frame.nuclearDetail * smoothstep(0.08, 1.5, lit) * (1.0 - smoothstep(0.35, 1.0, out.radius));
    out.flare = vec4f(diffraction(ray), spread, broad);
    let spikes = ceil(log2(lit / 15.0));
    let glare = floor(sqrt(max(log(lit / 0.15) / log(6.0), 0.0)));
    // Interpolate the distance in aura radii at full resolution across the quad.
    let aura = max(1.1 * out.radius, 2.6 * smoothstep(2.0, 14.0, lit) * spread);
    let reach = max(clamp(max(spikes, glare), ceil(broad), 12.0), ceil(2.7 * aura));
    out.corner = corner * ((reach + 0.5) / max(aura, 0.001));
    out.position = blockCorner(out.block, corner, reach, clip);
    return out;
  }

  // Coarse and fine points use distinct members of the same four associations.
  // A binding change never changes a point's key, location or emergence time.
  fn sampleStar(
    i: u32, center: vec3f, group: u32, member: u32,
    tint: vec3f, weight: f32, corner: vec2f, fine: f32,
  ) -> Varyings {
    var out: Varyings;
    let site = quarterKey(group ^ 0x1b873593u, member % 4u);
    let key = quarterKey(group, member);
    let visible = transmission(group, site, key, ages[i]);
    if (visible == 0.0) { return out; }
    let offset = stellarOffset(i, group, site, key);
    let view = frame.view * vec4f(center + offset, 1.0);
    if (view.z >= 0.0) { return out; }
    let across = starDiameter * frame.scale / (-view.z * 2.0 * frame.pixel);
    let gain = select(min(across, 16.0), nuclearGain(view.xyz), fine > 0.0);
    let light = starlight(tint, key, weight) * visible * gain * gain;
    return placeStar(view.xyz, frame.projection * view, light, key, corner, fine);
  }

  @vertex
  fn nuclearVertex(
    @builtin(vertex_index) index: u32,
    @builtin(instance_index) instance: u32,
  ) -> Varyings {
    var out: Varyings;
    // One extra quad per population carries the light between its stars.
    let each = u32(ceil(frame.samples)) + 1u;
    let particle = u32(populations[3u * u32(frame.stars) + instance / each]);
    let share = nearbyShare(particle);
    if (share <= 0.0) { return out; }
    let leaf = instance % each;
    let at = 3u * particle;
    let center = vec3f(positions[at], positions[at + 1u], positions[at + 2u]);
    let tint = vec3f(lights[at], lights[at + 1u], lights[at + 2u]);
    let group = mixBits(u32(keys[particle]));
    // The compact, slow-moving part of a mature population contributes the dither.
    let width = 0.08 * sizes[particle];
    let parent = frame.view * vec4f(center, 1.0);
    let radius = width * frame.scale / (2.0 * frame.pixel * max(-parent.z, 1e-9));
    let glow = nuclearGlowShare(particle, radius);
    if (leaf == each - 1u) {
      if (glow <= 0.0 || parent.z >= 0.0) { return out; }
      let clip = frame.projection * parent;
      let uv = clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
      let gain = nuclearGain(parent.xyz);
      out.block = blockOf(clip);
      out.position = blockCorner(out.block, cornerOf(index), ceil(3.2 * radius), clip);
      out.depth = -parent.z;
      out.cloud = vec4f(scatter(group), 0.0);
      out.glowRadius = radius;
      // A Gaussian with this dispersion integrates to 2πσ² blocks.
      let power = share * glow * gain * gain / (6.283185 * radius * radius);
      out.tint = tint * power * throughDust(uv, out.depth, width);
      return out;
    }
    let a = sampleWeight(leaf, u32(frame.samples));
    let b = sampleWeight(leaf, u32(frame.samples) + 1u);
    let weight = mix(a, b, fract(frame.samples));
    let association = quarterKey(group, leaf % 4u);
    let light = tint * share * (1.0 - glow);
    return sampleStar(particle, center, association, 16u + leaf / 4u, light, weight, cornerOf(index), 1.0);
  }

  @vertex
  fn vertexMain(
    @builtin(vertex_index) index: u32,
    @builtin(instance_index) instance: u32,
  ) -> Varyings {
    var out: Varyings;
    let leaves = u32(layer.leaves);
    let particle = instance / leaves;
    let at = 3u * particle;
    let leaf = instance % leaves;
    let star = layer.star > 0.0;
    let center = vec3f(positions[at], positions[at + 1u], positions[at + 2u]);
    let tint = vec3f(lights[at], lights[at + 1u], lights[at + 2u]);
    let size = select(sizes[particle], layer.size, layer.size > 0.0);
    // A layer drawn from the columns of another kind of particle skips those that give it no light
    if (all(tint == vec3f(0.0))) {
      return out;
    }
    let seed = mixBits(u32(keys[particle]));
    let key = quarterKey(seed, leaf % 4u);
    let age = ages[particle];
    let corner = cornerOf(index);
    if (star) {
      let depth = max(-(frame.view * vec4f(center, 1.0)).z, 1e-30);
      let weight = lightShare(leaf / 4u, size * frame.scale / (frame.pixel * depth), age);
      if (weight == 0.0) { return out; }
      let light = tint * (1.0 - nearbyShare(particle)) * (1.0 - fieldShare(age, depth));
      return sampleStar(particle, center, key, leaf / 4u, light, weight, corner, 0.0);
    }

    // The four pockets of ionized gas share a direction across the stellar nursery.
    let radius = birthRadii[particle];
    let association = scatter(key) * associationRadius(radius, age);
    let nursery = normalize(scatter(seed ^ 0x3f25c0b3u));
    let offset = nursery * (f32(leaf) - 1.5) * 0.065 * size;
    let region = association + offset;
    let extent = max(radius, size);
    out.parent = vec4f(scatter(seed) + frequency * region / extent, 0.5 * frequency * size / extent);
    let view = frame.view * vec4f(center + region, 1.0);
    let nebulaRadius = 0.5 * size;
    if (view.z >= nebulaRadius) { return out; }
    let depth = max(-view.z, nebulaRadius);
    let clip = frame.projection * vec4f(view.xy, -depth, 1.0);
    let wanted = size * frame.scale / depth;
    out.corner = corner;
    out.depth = depth;
    let pixels = wanted / frame.pixel;
    let resolved = nebulaDetail(pixels);
    let axis = normalize(nursery + 1.2 * scatter(key ^ 0x7b923d21u));
    // The gas starts to glow before the stars inside it are fully exposed.
    out.clearing = vec4f(axis, age - 0.55 * clearingTime(key));
    let width = cloudSpread(pixels, 1.0) * mix(1.0, 0.69 + 0.26 * roll(key, 0x6c8e9cf5u), resolved);
    var projected = footprint(corner, axis, width, resolved * (0.61 + roll(key, 0x3f92511cu)));
    out.cloud = vec4f(scatter(key), pixels);
    // Stretch neighboring fronts along their association's motion.
    let drift = vec3f(drifts[at], drifts[at + 1u], drifts[at + 2u]);
    let flow = drift * inverseSqrt(dot(drift, drift) + 0.00006);
    let bend = out.cloud.y + 0.5;
    out.front = vec4f(1.1 * flow, 0.36 + 1.4 * bend * bend);
    // Expand the projected footprint only once the clearing front is fully resolved.
    let volume = smoothstep(195.0, 390.0, pixels);
    out.toCloud = vec4f((vec4f(view.xyz / nebulaRadius, 0.0) * frame.view).xyz, volume);
    if (volume > 0.0) {
      // Bound all rays that can hit the cloud, even after its center passes the eye.
      let slope = 0.5 * frame.viewport / frame.scale;
      let bounds = sqrt(1.0 + slope * slope) + slope * ((depth + view.z) / nebulaRadius);
      // Keep the mean brightness of the elongated pockets as the bounds grow.
      projected = mix(projected, vec3f(corner * bounds / cloudExtent(pixels), 1.42), volume);
    }
    let placed = placeQuad(clip, projected.xy, wanted, layer.smallest);
    out.position = placed.position;
    out.tint = tint * placed.kept / projected.z;
    return out;
  }

  ${gasCloudCode}

  @fragment
  fn fragmentMain(in: Varyings) -> Light {
    if (layer.star > 0.0) {
      let delta = blockAt(in.position.xy) - in.block;
      if (in.glowRadius > 0.0) {
        let glow = nuclearGlow(delta, in.glowRadius, in.cloud.xyz, in.depth);
        return split(in.tint * glow, 0.0, in.depth);
      }
      // A distant point spills into adjacent blocks and four spikes. Cap the
      // brightness of the center and glare separately to preserve the star's color.
      let apart = abs(delta);
      let r2 = dot(apart, apart);
      let glare = pow(6.0, -r2);
      let strength = select(0.0, in.flare.x, delta.y == 0.0)
                   + select(0.0, in.flare.y, delta.x == 0.0);
      let spike = 0.01 * strength * exp2(1.0 - max(apart.x, apart.y));
      let lit = luminance(in.tint) * frame.exposure;
      let spilled = min(max(max(glare, spike) - 0.15 / max(lit, 1e-6), 0.0), 0.8 / max(lit, 1e-6));
      let peak = in.tint * min(1.0, 2.0 / max(lit, 1e-6));
      // Give the four neighbors more light than the diagonals, without extending the spikes.
      let edge = peak * (in.flare.w * max(0.0, 0.42 - 0.18 * r2));
      let center = peak * (1.0 - 0.22 * in.flare.w);
      var light = select(max(in.tint * (spilled * in.flare.z), edge), center, r2 < 0.5);
      if (in.radius > 0.35) {
        let disk = resolvedStar(delta, in.radius, peak, strength, in.cloud.xyz);
        light = mix(light, disk, smoothstep(0.35, 1.5, in.radius));
      }
      if (lit > 2.0 || in.radius > 0.0) {
        let aura = exp2(-dot(in.corner, in.corner));
        light += 0.033 * aura * max(vec3f(0.0), mix(vec3f(luminance(peak)), peak, 1.5));
      }
      // A star has a single depth. Keep its core in front of the disk as
      // it flies past, with a short transition across the plane of the lens.
      let star = light * in.twinkle;
      let near = smoothstep(0.0, 0.02, 1.0 - in.depth / frame.lensDepth);
      let cover = near * smoothstep(0.0, 0.35, luminance(star) * frame.exposure);
      return Light(vec4f(star * (1.0 - near), 0.0), vec4f(star * near, cover));
    }
    let emission = nebula(in);
    let dustFilter = throughDust(in.position.xy / frame.viewport, emission.a, 0.0);
    return split(dustFilter * emission.rgb, 0.0, emission.a);
  }
`;

// Transient flashes share the same pixel grid as the stars.
const flashCode = /* wgsl */ `
  ${frameCode}
  struct Varyings {
    @builtin(position) position: vec4f,
    @location(0) color: vec3f,
    @location(1) depth: f32,
    @location(2) half: f32,
    @location(3) @interpolate(flat) block: vec2f,
    @location(4) @interpolate(flat) spikes: vec2f,
  };

  @vertex
  fn vertexMain(
    @builtin(vertex_index) index: u32,
    @location(0) center: vec3f,
    @location(1) size: f32,
    @location(2) color: vec3f,
  ) -> Varyings {
    let corner = cornerOf(index);
    var out: Varyings;
    // Flash positions are relative to the camera target to preserve precision at close range.
    let view = vec4f((frame.view * vec4f(center, 0.0)).xyz - vec3f(0.0, 0.0, frame.distance), 1.0);
    if (view.z >= 0.0) { return out; }
    // A point's light falls as the square of its distance, and its spikes shrink with it. Within
    // forty kiloparsecs, about the first view, it shows in full
    let near = min(1.0, 40.0 / max(-view.z, 1e-3));
    out.half = size * 0.5 * near;
    out.color = color * near * near;
    out.spikes = diffraction(normalize(view.xyz).xy);
    let clip = frame.projection * view;
    out.block = blockOf(clip);
    out.depth = -view.z;
    out.position = blockCorner(out.block, corner, ceil(out.half * 0.5), clip);
    return out;
  }

  @fragment
  fn fragmentMain(in: Varyings) -> Light {
    let delta = blockAt(in.position.xy) - in.block;
    let across = abs(delta) * 2.0;
    let along = min(across / max(in.half, 1e-3), vec2f(1.0));
    let core = exp(-dot(across, across) / 2.0);
    let spikes = (1.0 - along) * (1.0 - along) * exp(-2.0 * across.yx * across.yx);
    return split(in.color * min(core + 0.6 * dot(in.spikes, spikes), 1.0), 0.0, in.depth);
  }
`;

// The sky and the accretion flow share the same light rays at different resolutions.
// Strong-field deflection, Bozza (2002). https://doi.org/10.1103/PhysRevD.66.103001
const lensCode = /* wgsl */ `
  const shadowRadius = 3.0 * sqrt(3.0);
  struct LensRay { direction: vec3f, hole: vec3f, along: f32, side: vec3f, b: f32 };

  // Approximate Schwarzschild bending in radians. Use the weak-field series far out
  // and the strong-field limit near the photon sphere (Bozza 2002).
  // Only (1 + cos θ) / 2 of the bend lies ahead of the eye.
  fn deflection(ray: LensRay) -> f32 {
    if (ray.b <= shadowRadius) { return 0.0; }
    let b = ray.b;
    let weak = 4.0 / b + 11.781 / (b * b) + 42.667 / (b * b * b);
    let strong = -log(b / shadowRadius - 1.0) - 0.4002;
    return max(weak, strong) * (1.0 + ray.along) * 0.5;
  }

  // From a camera x away, a ray at θ to the hole passes at b = x sin θ / √(1 - 2 / x)
  // in units of GM / c².
  fn lensRay(pixel: vec2f, x: f32) -> LensRay {
    let offset = (pixel - frame.viewport * 0.5) * vec2f(1.0, -1.0);
    let d = normalize(vec3f(offset, -frame.scale));
    let hole = vec3f(frame.holeX, frame.holeY, frame.holeZ);
    let along = dot(d, hole);
    let side = d - hole * along;
    return LensRay(d, hole, along, side, x * length(side) / sqrt(1.0 - 2.0 / x));
  }
`;

// Light adds up in linear color in half float targets, which can hold far more than white. This
// pass bends the light from behind the black hole, adds the light from in front, exposes it, maps
// it to what a screen shows and encodes it as sRGB. Lit gas is then shown in a few coarse steps
// blended by an ordered dither, while the dark stays smooth, so light looks crunchy and shadow soft
const toneCode = /* wgsl */ `
  ${frameCode}
  ${interiorCode}
  @group(1) @binding(0) var behind: texture_2d<f32>;
  @group(1) @binding(1) var front: texture_2d<f32>;
  @group(1) @binding(2) var gasBehind: texture_2d<f32>;
  @group(1) @binding(3) var gasFront: texture_2d<f32>;
  @group(1) @binding(4) var linear: sampler;
  @group(1) @binding(5) var inflow: texture_2d<f32>;
  @group(1) @binding(6) var halo: texture_2d<f32>;
  @group(1) @binding(7) var field: texture_2d<f32>;
  @group(1) @binding(8) var sight: texture_3d<f32>;
  ${densityColorCode}

  // The fraction of light that escapes a mixture of emitters and absorbers. Near zero,
  // use the first two terms of the series to keep faint glows accurate.
  fn transmission(depth: f32) -> f32 {
    if (depth < 1e-2) {
      return 1.0 - 0.5 * depth;
    }
    return (1.0 - exp(-depth)) / depth;
  }

  // Diffuse glow comes from the cloud itself. Mix it with a single dusty
  // layer so bright gas on the near side still shows through a thick column.
  fn gasLight(gas: vec4f) -> vec3f {
    let visible = 0.62 * gas.rgb * transmission(luminance(gas.rgb) / 0.135);
    let depth = dustDepth(gas.a, 1.0);
    return visible * vec3f(transmission(depth.r), transmission(depth.g), transmission(depth.b));
  }

  // Folds a coordinate back into 0 to size, as if the screen were mirrored at its edges
  fn mirror(at: vec2f, size: vec2f) -> vec2f {
    let wrapped = at - 2.0 * size * floor(at / (2.0 * size));
    return min(wrapped, 2.0 * size - wrapped);
  }

  ${lensCode}

  // A ray inside the shadow falls in. Mirror the screen for sky out of view.
  fn bend(pixel: vec2f) -> vec3f {
    if (frame.lensMass <= 0.0) {
      return vec3f(pixel, 1.0);
    }
    let x = frame.lensDepth / frame.lensMass;
    // Inside the photon sphere every inward ray falls in
    if (x <= 3.0) {
      return vec3f(pixel, 0.0);
    }
    let ray = lensRay(pixel, x);
    if (ray.b <= shadowRadius) {
      return vec3f(pixel, 0.0);
    }
    let seen = atan2(length(ray.side), ray.along) - deflection(ray);
    let source = ray.hole * cos(seen) + normalize(ray.side) * sin(seen);
    let at = frame.viewport * 0.5 + vec2f(source.x, -source.y) / max(abs(source.z), 1e-6) * frame.scale;
    return vec3f(mirror(at, frame.viewport - 1.0), 1.0);
  }

  // A triangle that covers the screen
  @vertex
  fn vertexMain(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
    let corner = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
    return vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
  }

  @fragment
  fn fragmentMain(@builtin(position) position: vec4f) -> @location(0) vec4f {
    // Lensing keeps surface brightness, so each pixel only shows light from somewhere else
    let bent = bend(position.xy);
    // Interpolate the diffuse gas between blocks and keep points sharp.
    var glow = gasLight(projectedGas(gasBehind, linear, bent.xy / frame.viewport)) * bent.z
      + gasLight(projectedGas(gasFront, linear, position.xy / frame.viewport));
    // The halo modulates only the simulated gas, before adding starlight.
    if (frame.halo > 0.0) {
      // Clamp the filter to the part of the target covered by halo rays.
      let at = min(position.xy / frame.viewport * frame.haloSize, frame.haloSize - 0.5);
      let cloud = textureSampleLevel(halo, linear, at / vec2f(textureDimensions(halo)), 0.0);
      glow += glow * cloud.a + luminance(glow) * cloud.rgb;
    }
    // Inside the disk the local gas lights its own foreground and veils distant clouds.
    if (frame.inside > 0.0) {
      let local = textureSampleLevel(sight, linear, sightline(bent.xy / frame.viewport, width), 0.0);
      let scattered = local.rgb * vec3f(0.018, 0.031, 0.049);
      let background = glow * exp(-dustDepth(local.a * 0.72, 1.5));
      // Compress bright columns gradually so even dense gas retains its folds.
      let level = max(luminance(scattered) / 0.038, 0.0001);
      let lit = scattered * (asinh(level) / level);
      // Bring up the foreground before the projected ridges fade.
      glow = mix(glow, background + lit * bent.z, frame.inside * (2.0 - frame.inside));
    }
    var stars = vec3f(0.0);
    if (frame.diffuse > 0.0) {
      stars = textureSampleLevel(field, linear, position.xy / frame.viewport, 0.0).rgb;
    }
    let foreground = textureLoad(front, vec2i(position.xy), 0);
    let cover = min(1.0, foreground.a);
    let distant = glow + stars + textureLoad(behind, vec2i(bent.xy), 0).rgb * bent.z;
    let light = distant * (1.0 - cover) + foreground.rgb;
    let color = encode(aces(light * frame.exposure));
    // Fewer steps of brightness the brighter the gas, from smooth in the dark to a handful in the
    // light. Stars and glows stay solid, so only pixels whose light is mostly gas step. Only the
    // brightness steps, so the color keeps its hue
    let brightness = luminance(color);
    let gas = smoothstep(0.6, 1.0, luminance(glow) / max(luminance(light), 1e-6));
    let steps = mix(64.0, 24.0, smoothstep(0.12, 0.5, brightness) * gas);
    let block = blockAt(position.xy);
    let threshold = dither(block);
    let stepped = floor(brightness * steps + threshold) / steps;
    let sky = showDensity(min(color * stepped / max(brightness, 1e-4), vec3f(1.0)), position.xy);
    if (frame.hasInflow == 0.0) { return vec4f(sky, 1.0); }
    // Adjust to the bright nucleus and preserve stars crossing in front of it.
    let starlight = smoothstep(0.45, 0.95, luminance(sky));
    let background = sky * (1.0 - 0.72 * frame.glare * (1.0 - starlight));
    let uv = position.xy / (2.0 * frame.pixel * vec2f(textureDimensions(inflow)));
    let flow = mix(textureLoad(inflow, vec2i(block), 0), textureSampleLevel(inflow, linear, uv, 0.0), 0.7);
    return vec4f(mix(flow.rgb + (1.0 - flow.a) * background, sky, cover), 1.0);
  }
`;

// Each flash carries its position, size and color.
const FLASH_STRIDE = 7;
type FlashBatch = { data: Float32Array; count: number; buffer: GPUBuffer };
// The sprite columns of a layer's particles, each uploaded from the table column of its name.
// Gas is uploaded as its state and how much of it still shows and a star with its age, and their
// light and dust are worked out from those on the GPU
type Columns = Record<
  | 'position'
  | 'light'
  | 'size'
  | 'key'
  | 'drift'
  | 'age'
  | 'birthRadius'
  | 'dust'
  | 'state'
  | 'fade'
  | 'incident',
  GPUBuffer
>;
type PointLayer = {
  columns: Columns;
  group: GPUBindGroup;
  count: number;
  leaves: number;
  visible: boolean;
};

const additive: GPUBlendState = {
  color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
};

export async function createRenderer(canvas: HTMLCanvasElement | OffscreenCanvas) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('This browser has no WebGPU');
  const device = await adapter.requestDevice();
  const context = canvas.getContext('webgpu')!;
  const screen = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format: screen, alphaMode: 'opaque' });
  const target = { format: 'rgba16float', blend: additive } as const;

  // The uniform struct ends on a 16 byte boundary
  const frameData = new Float32Array(84);
  const frameBuffer = device.createBuffer({
    size: frameData.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const frameLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
    ],
  });
  const frameGroup = device.createBindGroup({
    layout: frameLayout,
    entries: [{ binding: 0, resource: { buffer: frameBuffer } }],
  });
  const layerLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} },
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((binding) => ({
        binding,
        visibility: GPUShaderStage.VERTEX,
        buffer: { type: 'read-only-storage' as const },
      })),
    ],
  });

  const cloudBindings: GPUBindGroupLayoutEntry[] = [
    {
      binding: 1,
      visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
      texture: { viewDimension: '3d' },
    },
    { binding: 2, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, sampler: {} },
  ];
  const cloudLayout = device.createBindGroupLayout({
    entries: [
      ...cloudBindings,
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '3d' } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '3d' } },
      { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '3d' } },
      { binding: 6, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
    ],
  });
  function grid(format: GPUTextureFormat) {
    return device.createTexture({
      dimension: '3d',
      size: [FLOW_SIZE, FLOW_SIZE, FLOW_SIZE],
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
  }
  const flow = grid('rgba16float');
  const incident = grid('rgba16float');
  const youngStars = grid('r16float');
  const haloField = device.createTexture({
    dimension: '3d',
    size: [96, 96, 96],
    format: 'rgba16float',
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
  });
  const haloPipeline = device.createComputePipeline({
    layout: 'auto',
    compute: { module: device.createShaderModule({ code: frameCode + haloCode }) },
  });
  const flowData = new Float16Array(FLOW_LENGTH / 2);
  const lightData = new Float16Array(FLOW_SIZE ** 3);
  const pointModule = device.createShaderModule({ code: pointCode });
  const pointLayout = device.createPipelineLayout({
    bindGroupLayouts: [
      frameLayout,
      layerLayout,
      device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, texture: {} },
          ...cloudBindings,
          { binding: 3, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, sampler: {} },
          {
            binding: 4,
            visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
            texture: { viewDimension: '3d' },
          },
        ],
      }),
    ],
  });
  const pointPipeline = device.createRenderPipeline({
    layout: pointLayout,
    vertex: { module: pointModule, entryPoint: 'vertexMain' },
    fragment: {
      module: pointModule,
      entryPoint: 'fragmentMain',
      targets: [target, target],
    },
    primitive: { topology: 'triangle-strip' },
  });

  /** A buffer for one sprite column of a number of particles, four bytes a number. */
  function createColumn(capacity: number, width: number) {
    return device.createBuffer({
      size: capacity * width * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
  }

  function createColumns(capacity: number, kind: 'stars' | 'gas' | 'darkMatter'): Columns {
    // The shared layout needs a binding for each column even on layers that never read it.
    const stars = kind === 'stars' ? capacity : 1;
    const gas = kind === 'gas' ? capacity : 1;
    const luminous = kind === 'darkMatter' ? 1 : capacity;
    return {
      position: createColumn(capacity, 3),
      light: createColumn(luminous, 3),
      size: createColumn(luminous, 1),
      key: createColumn(capacity, 1),
      drift: createColumn(luminous, 3),
      age: createColumn(stars, 1),
      birthRadius: createColumn(stars, 1),
      dust: createColumn(gas, 1),
      incident: createColumn(gas, 4),
      // Gas state or stellar mass, binding, local detail and nearby row indices.
      state: createColumn(capacity, kind === 'darkMatter' ? 1 : 4),
      fade: createColumn(gas, 1),
    };
  }

  /**
   * A layer draws the particles its columns hold. Given a size, every particle measures that
   * across in kiloparsecs instead of its own.
   */
  function createLayer(
    columns: Columns,
    shape: 'glow' | 'darkMatter' | 'star',
    smallest = 0,
    sharpness = 0,
    size = 0
  ): PointLayer {
    const leaves = shape === 'glow' ? 4 : shape === 'star' ? 64 : 1;
    const uniforms = device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(
      uniforms,
      0,
      new Float32Array([smallest, sharpness, Number(shape === 'star'), leaves, size])
    );
    return {
      columns,
      group: device.createBindGroup({
        layout: layerLayout,
        entries: [
          { binding: 0, resource: { buffer: uniforms } },
          ...[
            columns.position,
            columns.light,
            columns.size,
            columns.key,
            columns.drift,
            // Gas shares the stellar age slot with the incident light vector.
            columns === gasColumns ? columns.incident : columns.age,
            columns.birthRadius,
            shape === 'glow' ? columns.dust : columns.state,
          ].map((buffer, i) => ({ binding: i + 1, resource: { buffer } })),
        ],
      }),
      count: 0,
      leaves,
      visible: true,
    };
  }

  // Gas and the stars it can become share a particle budget.
  const stars = createColumns(MAX_GAS_COUNT, 'stars');
  const nebulae = { ...stars, light: createColumn(MAX_GAS_COUNT, 3) };

  const flashModule = device.createShaderModule({ code: flashCode });
  const flashBatch = (): FlashBatch => ({
    data: new Float32Array(64 * FLASH_STRIDE),
    count: 0,
    buffer: device.createBuffer({
      size: 64 * FLASH_STRIDE * 4,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    }),
  });

  const toneModule = device.createShaderModule({ code: toneCode });
  const tonePipeline = device.createRenderPipeline({
    layout: device.createPipelineLayout({
      bindGroupLayouts: [
        frameLayout,
        device.createBindGroupLayout({
          entries: [
            ...[0, 1, 2, 3].map((binding) => ({
              binding,
              visibility: GPUShaderStage.FRAGMENT,
              texture: {},
            })),
            { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
            { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: {} },
            { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: {} },
            { binding: 7, visibility: GPUShaderStage.FRAGMENT, texture: {} },
            { binding: 8, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '3d' } },
            { binding: 9, visibility: GPUShaderStage.FRAGMENT, texture: {} },
          ],
        }),
      ],
    }),
    vertex: { module: toneModule },
    fragment: { module: toneModule, targets: [{ format: screen }] },
  });

  const gasLayout = device.createPipelineLayout({
    bindGroupLayouts: [frameLayout, layerLayout, cloudLayout],
  });
  const gasPipelines = [0, 1].map((coarse) => {
    const constants = { coarse };
    return device.createRenderPipeline({
      layout: gasLayout,
      vertex: { module: pointModule, entryPoint: 'gasVertex', constants },
      fragment: {
        module: pointModule,
        entryPoint: 'gasFragment',
        constants,
        targets: [target, target, target],
      },
      primitive: { topology: 'triangle-strip' },
    });
  });
  const linear = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  const darkModule = device.createShaderModule({ code: frameCode + darkMatterCode });
  const countLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX, texture: {} },
      { binding: 1, visibility: GPUShaderStage.VERTEX, sampler: {} },
    ],
  });
  function darkPipeline(kind: 'dot' | 'count' | 'density') {
    const layouts = [frameLayout, layerLayout];
    if (kind === 'density') layouts.push(countLayout);
    return device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: layouts }),
      vertex: { module: darkModule, entryPoint: kind + 'Vertex' },
      fragment: {
        module: darkModule,
        entryPoint: kind + 'Fragment',
        targets: kind === 'dot' ? [target, target] : [{ format: 'r16float', blend: additive }],
      },
      primitive: { topology: 'triangle-strip' },
    });
  }
  const countPipeline = darkPipeline('count');
  const densityPipeline = darkPipeline('density');

  // Keep views and attachments for the life of the textures.
  function createTargets(width: number, height: number, columns: number, rows: number) {
    const textures: GPUTexture[] = [];
    function createTexture(
      w: number,
      h: number,
      mipLevelCount = 1,
      format: GPUTextureFormat = target.format
    ) {
      const texture = device.createTexture({
        size: [w, h],
        mipLevelCount,
        format,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      textures.push(texture);
      return texture;
    }
    const points = Array.from({ length: 2 }, () => createTexture(width, height).createView());
    // One field sample per three star blocks.
    const field = createTexture(Math.ceil(columns / 3), Math.ceil(rows / 3)).createView();
    const halo = createTexture(columns, rows).createView();
    const counts = createTexture(countGridSize, countGridSize, 1, 'r16float').createView();
    const density = createTexture(
      Math.ceil(columns / 2),
      Math.ceil(rows / 2),
      1,
      'r16float'
    ).createView();
    const countGroup = device.createBindGroup({
      layout: countLayout,
      entries: [
        { binding: 0, resource: counts },
        { binding: 1, resource: linear },
      ],
    });
    // Draw behind, front and dust together. Level zero keeps one sample per
    // dither block. Level two covers a 4 × 4 patch for broad, smooth gas.
    const gas = Array.from({ length: 3 }, () => createTexture(columns, rows, 3));
    const [behind, front, dust] = gas.map((layer) => layer.createView());
    // After both stellar passes, reuse the detailed dust level for the inflow.
    const inflow = gas[2].createView({ mipLevelCount: 1 });
    const attachment = (view: GPUTextureView): GPURenderPassColorAttachment => ({
      view,
      loadOp: 'clear',
      storeOp: 'store',
    });
    return {
      width,
      height,
      columns,
      rows,
      gasPasses: gasPipelines.map((pipeline, level) => ({
        pipeline,
        pass: {
          colorAttachments: gas.map((layer) =>
            attachment(layer.createView({ baseMipLevel: level * 2, mipLevelCount: 1 }))
          ),
        },
      })),
      pointPass: { colorAttachments: points.map(attachment) },
      fieldPass: { colorAttachments: [attachment(field)] },
      darkPasses: [
        { pipeline: countPipeline, pass: { colorAttachments: [attachment(counts)] } },
        { pipeline: densityPipeline, pass: { colorAttachments: [attachment(density)] }, countGroup },
      ],
      volumePass: { colorAttachments: [attachment(inflow), attachment(halo)] },
      dustGroup: device.createBindGroup({
        layout: pointPipeline.getBindGroupLayout(2),
        entries: [
          { binding: 0, resource: dust },
          ...clouds,
          { binding: 3, resource: linear },
          { binding: 4, resource: interior.rays },
        ],
      }),
      group: device.createBindGroup({
        layout: tonePipeline.getBindGroupLayout(1),
        entries: [...points, behind, front, linear, inflow, halo, field, interior.rays, density].map(
          (resource, binding) => ({
            binding,
            resource,
          })
        ),
      }),
      destroy() {
        for (const texture of textures) texture.destroy();
      },
    };
  }

  const repeating = device.createSampler({
    addressModeU: 'repeat',
    addressModeV: 'repeat',
    addressModeW: 'repeat',
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
  });
  const dustTextures = createDustTextures(device);
  const gasColumns = createColumns(MAX_GAS_COUNT, 'gas');
  const interior = createInterior(device, frameCode, {
    frame: frameBuffer,
    gas: gasColumns,
    stars,
    clouds: dustTextures.clouds,
    repeating,
    flow,
    linear,
  });
  const shading = createShading(device, {
    gas: gasColumns,
    stars,
    nebulae,
    capacity: MAX_GAS_COUNT,
  });
  const clouds = [
    { binding: 1, resource: dustTextures.clouds },
    { binding: 2, resource: repeating },
  ];
  const halo = haloField.createView();
  const shapeGroup = device.createBindGroup({
    layout: haloPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: frameBuffer } },
      ...clouds,
      { binding: 3, resource: flow.createView() },
      { binding: 4, resource: halo },
      { binding: 5, resource: youngStars.createView() },
      { binding: 6, resource: incident.createView() },
    ],
  });
  const center = frameData.subarray(60, 63);
  const haloCenter = new Float32Array(3);
  let haloTime: number | undefined;
  return {
    canvas,
    cssWidth: canvas.width,
    cssHeight: canvas.height,
    device,
    tonePipeline,
    createTargets,
    light: null as ReturnType<typeof createTargets> | null,
    context,
    frameBuffer,
    frameGroup,
    frameData,
    pointPipeline,
    dotPipeline: darkPipeline('dot'),
    shading,
    // How bright what shines typically is per area, as last metered, for the exposure
    brightness: 0,
    drawInterior(encoder: GPUCommandEncoder, count: number) {
      interior.draw(encoder, count, center);
    },
    fieldPipeline: device.createRenderPipeline({
      layout: pointLayout,
      vertex: { module: pointModule, entryPoint: 'fieldVertex' },
      fragment: { module: pointModule, entryPoint: 'fieldFragment', targets: [target] },
      primitive: { topology: 'triangle-strip' },
    }),
    // Resolve nearby populations on either side of the binding threshold.
    nuclearPipeline: device.createRenderPipeline({
      layout: pointLayout,
      vertex: { module: pointModule, entryPoint: 'nuclearVertex' },
      fragment: { module: pointModule, entryPoint: 'fragmentMain', targets: [target, target] },
      primitive: { topology: 'triangle-strip' },
    }),
    volumePipeline: device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, cloudLayout] }),
      vertex: { module: toneModule },
      fragment: {
        module: device.createShaderModule({ code: frameCode + lensCode + interiorCode + volumeCode }),
        targets: [
          {
            format: target.format,
            blend: {
              color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
            },
          },
          target,
        ],
      },
    }),
    cloudGroup: device.createBindGroup({
      layout: cloudLayout,
      entries: [
        ...clouds,
        { binding: 3, resource: halo },
        { binding: 4, resource: interior.rays },
        { binding: 5, resource: dustTextures.density },
        { binding: 6, resource: linear },
      ],
    }),
    // The gas and young clusters share a volume that an orbit can reuse.
    shapeHalo(encoder: GPUCommandEncoder) {
      if (haloTime === frameData[57] && center.every((x, i) => x === haloCenter[i])) return;
      const pass = encoder.beginComputePass();
      pass.setPipeline(haloPipeline);
      pass.setBindGroup(0, shapeGroup);
      const groups = haloField.width / 4;
      pass.dispatchWorkgroups(groups, groups, groups);
      pass.end();
      haloTime = frameData[57];
      haloCenter.set(center);
    },
    uploadVolume: (field: Float32Array, positions?: Float32Array, ages?: Float32Array) => {
      haloTime = undefined;
      interior.invalidate();
      let start = 0;
      for (const texture of [flow, incident]) {
        flowData.set(field.subarray(start, start + flowData.length));
        device.queue.writeTexture(
          { texture },
          flowData,
          { bytesPerRow: 8 * FLOW_SIZE, rowsPerImage: FLOW_SIZE },
          [FLOW_SIZE, FLOW_SIZE, FLOW_SIZE]
        );
        start += flowData.length;
      }
      if (!positions || !ages || !lightClouds(positions, ages, lightData)) return;
      device.queue.writeTexture(
        { texture: youngStars },
        lightData,
        { bytesPerRow: 2 * FLOW_SIZE, rowsPerImage: FLOW_SIZE },
        [FLOW_SIZE, FLOW_SIZE, FLOW_SIZE]
      );
    },
    layers: {
      darkMatter: createLayer(createColumns(MAX_DARK_MATTER_COUNT, 'darkMatter'), 'darkMatter'),
      // Three samples across even a distant cloud keep it visible as it moves between texels.
      gas: createLayer(gasColumns, 'glow', 6),
      nebulae: createLayer(nebulae, 'glow', 1, 3, NEBULA_DIAMETER),
      stars: createLayer(stars, 'star'),
    },
    // Flashes add their light before the lens bends it
    flashPipeline: device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout] }),
      vertex: {
        module: flashModule,
        buffers: [
          {
            arrayStride: FLASH_STRIDE * 4,
            stepMode: 'instance',
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32' },
              { shaderLocation: 2, offset: 16, format: 'float32x3' },
            ],
          },
        ],
      },
      fragment: {
        module: flashModule,
        targets: [target, target],
      },
      primitive: { topology: 'triangle-strip' },
    }),
    // How much light is scaled before it is mapped to the screen, set by the frontend
    exposure: 1 / 0.6,
    viewTime: 0,
    elapsed: 0,
    lens: createLens(),
    lenses: [] as Lens[],
    diskPasses: createDiskPasses(device, frameLayout, frameData, frameGroup),
    nearbyStars: 0,
    // What the camera looks at, which sprites are placed from
    origin: [0, 0, 0] as [number, number, number],
    flashes: flashBatch(),
  };
}

export type Renderer = Awaited<ReturnType<typeof createRenderer>>;

/** Adds a point of light to a batch, growing it when full. */
export function addFlash(
  renderer: Renderer,
  x: number,
  y: number,
  z: number,
  size: number,
  r: number,
  g: number,
  b: number,
  opacity: number
) {
  const batch = renderer.flashes;
  if ((batch.count + 1) * FLASH_STRIDE > batch.data.length) {
    const data = new Float32Array(batch.data.length * 2);
    data.set(batch.data);
    batch.data = data;
    batch.buffer.destroy();
    batch.buffer = renderer.device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
  }
  const at = batch.count++ * FLASH_STRIDE;
  const { data } = batch;
  data[at] = x - renderer.origin[0];
  data[at + 1] = y - renderer.origin[1];
  data[at + 2] = z - renderer.origin[2];
  data[at + 3] = size;
  data[at + 4] = r * opacity;
  data[at + 5] = g * opacity;
  data[at + 6] = b * opacity;
}

// Fade over two octaves as the camera enters the central kiloparsec.
export function nuclearDetail(distance: number) {
  const t = Math.min(1, Math.max(0, -Math.log2(distance) / 2));
  return t * t * (3 - 2 * t);
}

// Resolve up to 50% more samples from 160 to 80 pc with a smooth transition.
export function nuclearSamples(populations: number, distance: number) {
  if (!populations) return 0;
  const base = Math.max(16, Math.min(512, Math.floor(65536 / populations)));
  const t = Math.min(1, Math.max(0, (0.16 - distance) / 0.08));
  return base * (1 + 0.5 * t * t * (3 - 2 * t));
}

/**
 * Lights the particles, draws their layers and transient flashes, bends and maps the light they
 * add up to onto the screen, and meters it for the exposure.
 */
export function draw(renderer: Renderer, camera: Camera) {
  const { device, canvas, frameData, layers } = renderer;
  frameData.set(camera.projection, 0);
  frameData.set(camera.view, 16);
  frameData[32] = canvas.width;
  frameData[33] = canvas.height;
  frameData[34] = canvas.height / (2 * Math.tan(camera.fov / 2));
  // Keep the halo's angular size limit fixed as the lens narrows.
  frameData[35] = 511 * camera.magnification;
  frameData[36] = canvas.width / renderer.cssWidth;
  placeLens(frameData, renderer.lens, camera);
  const distance = camera.orbit[0];
  const nearbyStars = renderer.nearbyStars;
  const detail = nuclearDetail(distance);
  // Round the same float32 value as the shader so the instance strides agree.
  frameData[77] = detail ? nuclearSamples(nearbyStars, distance) : 0;
  const samples = Math.ceil(frameData[77]);
  // Keep the rest of the star field steady as the first or last group changes membership.
  frameData[78] = detail;
  const dark = layers.darkMatter;
  const showDark = dark.visible && dark.count > 0;
  const span = (distance * Math.min(canvas.width, canvas.height)) / frameData[34];
  const blend = showDark ? haloBlend(span) : 0;
  frameData[79] = blend;
  frameData[42] = renderer.exposure;
  frameData[43] = distance;
  frameData[45] = renderer.viewTime;
  frameData[57] = renderer.elapsed;
  frameData[58] = layers.stars.count;
  // Let the local volume take over from the coarse halo as the camera enters the disk.
  frameData[59] = Math.max(0, Math.min(1, (distance - 1.72) / 0.43, (170 - distance) / 100));
  frameData.set(camera.target, 60);
  frameData[67] = camera.shimmerLag;
  // Resolve the field back into individual samples as the camera enters the disk.
  const wide = Math.min(1, Math.max(0, (distance - 1.9) / 3.1));
  const inside = Math.min(1, Math.max(0, (2.15 - distance) / 1.25));
  const localGas = layers.gas.visible && layers.gas.count ? inside * inside * (3 - 2 * inside) : 0;
  // Retain diffuse light behind nearby clouds. Stars close to the camera still resolve fully.
  frameData[68] =
    layers.stars.visible && layers.stars.count
      ? 0.64 * wide * wide * (3 - 2 * wide) + 0.39 * localGas
      : 0;
  frameData[69] = localGas;
  // Three mip levels need at least four texels even during a resize.
  const columns = Math.max(4, Math.ceil(renderer.cssWidth / 2));
  const rows = Math.max(4, Math.ceil(renderer.cssHeight / 2));
  // Near the disk the finest halo cells (1/18 kpc) span at least eight
  // page pixels. Two rays across a cell still resolve the halo.
  const cellPixels = frameData[34] / (18 * distance * frameData[36]);
  const stride = cellPixels >= 8 ? 2 : 1;
  frameData[70] = Math.ceil(columns / stride);
  frameData[71] = Math.ceil(rows / stride);
  const disks = renderer.diskPasses(camera, renderer.lenses, renderer.lens, columns, rows);
  device.queue.writeBuffer(renderer.frameBuffer, 0, frameData);
  if (renderer.flashes.count > 0) {
    const { flashes } = renderer;
    device.queue.writeBuffer(flashes.buffer, 0, flashes.data, 0, flashes.count * FLASH_STRIDE);
  }

  let light = renderer.light;
  if (
    !light ||
    light.width !== canvas.width ||
    light.height !== canvas.height ||
    light.columns !== columns ||
    light.rows !== rows
  ) {
    light?.destroy();
    light = renderer.light = renderer.createTargets(canvas.width, canvas.height, columns, rows);
  }

  const encoder = device.createCommandEncoder();
  renderer.shading.shade(encoder, layers.gas.count, layers.stars.count);
  if (localGas > 0) renderer.drawInterior(encoder, layers.gas.count + layers.stars.count);
  for (const { pipeline, pass } of light.gasPasses) {
    const gas = encoder.beginRenderPass(pass);
    if (layers.gas.visible && layers.gas.count > 0) {
      gas.setPipeline(pipeline);
      gas.setBindGroup(0, renderer.frameGroup);
      gas.setBindGroup(1, layers.gas.group);
      gas.setBindGroup(2, renderer.cloudGroup);
      gas.draw(4, layers.gas.count);
    }
    gas.end();
  }

  if (frameData[68] > 0) {
    const field = encoder.beginRenderPass(light.fieldPass);
    field.setPipeline(renderer.fieldPipeline);
    field.setBindGroup(0, renderer.frameGroup);
    field.setBindGroup(1, layers.stars.group);
    field.setBindGroup(2, light.dustGroup);
    field.draw(4, layers.stars.count);
    field.end();
  }

  if (blend > 0) {
    for (const { pipeline, pass, countGroup } of light.darkPasses) {
      const map = encoder.beginRenderPass(pass);
      map.setPipeline(pipeline);
      map.setBindGroup(0, renderer.frameGroup);
      map.setBindGroup(1, dark.group);
      if (countGroup) map.setBindGroup(2, countGroup);
      map.draw(4, dark.count);
      map.end();
    }
  }

  const pass = encoder.beginRenderPass(light.pointPass);
  pass.setBindGroup(0, renderer.frameGroup);
  if (showDark && blend < 1) {
    pass.setPipeline(renderer.dotPipeline);
    pass.setBindGroup(1, dark.group);
    pass.draw(4, dark.count);
  }
  pass.setBindGroup(2, light.dustGroup);
  pass.setPipeline(renderer.pointPipeline);
  for (const layer of [layers.nebulae, layers.stars]) {
    if (!layer.visible || layer.count === 0) continue;
    pass.setBindGroup(1, layer.group);
    pass.draw(4, layer.count * layer.leaves);
  }
  if (layers.stars.visible && samples) {
    pass.setPipeline(renderer.nuclearPipeline);
    pass.setBindGroup(1, layers.stars.group);
    pass.draw(4, nearbyStars * (samples + 1));
  }
  if (renderer.flashes.count > 0) {
    pass.setPipeline(renderer.flashPipeline);
    pass.setVertexBuffer(0, renderer.flashes.buffer);
    pass.draw(4, renderer.flashes.count);
  }
  pass.end();

  if (frameData[80] > 0 || frameData[59] > 0) {
    if (frameData[59] > 0) renderer.shapeHalo(encoder);
    const volume = encoder.beginRenderPass(light.volumePass);
    volume.setPipeline(renderer.volumePipeline);
    volume.setBindGroup(1, renderer.cloudGroup);
    for (const { group, area } of disks) {
      volume.setBindGroup(0, group);
      volume.setScissorRect(area.x, area.y, area.width, area.height);
      volume.draw(3);
    }
    if (!disks.length) {
      volume.setBindGroup(0, renderer.frameGroup);
      volume.draw(3);
    }
    volume.end();
  }

  const tone = encoder.beginRenderPass({
    colorAttachments: [
      {
        view: renderer.context.getCurrentTexture().createView(),
        loadOp: 'clear',
        storeOp: 'store',
      },
    ],
  });
  tone.setPipeline(renderer.tonePipeline);
  tone.setBindGroup(0, renderer.frameGroup);
  tone.setBindGroup(1, light.group);
  tone.draw(3);
  tone.end();
  const reading = renderer.shading.meter(encoder, layers.gas.count, layers.stars.count);
  device.queue.submit([encoder.finish()]);
  void reading?.((typical) => {
    renderer.brightness = typical;
  });
  renderer.flashes.count = 0;
}
