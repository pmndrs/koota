import { MAX_DARK_MATTER_COUNT, MAX_GAS_COUNT } from '../../halo/config';
import { diskCode } from './accretion-disk';
import type { Camera } from './camera';
import { countGridSize, darkMatterCode, densityColorCode, haloBlend } from './dark-matter';
import { createDustTextures } from './dust';
import { gasCloudCode } from './gas-clouds';
import { FLOW_LENGTH, FLOW_SIZE } from './gas-flow';
import { inflowCode } from './inflow';
import { createInterior, interiorCode } from './interstellar-gas';
import { createShading, NEBULA_DIAMETER } from './shading';
import { CLUSTER_BATCH_SIZE, starlightCode } from './starlight';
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
// disk is from 0 for the swollen flow of a starved hole to 1, its Bondi radius in kpc and the
// radius in kpc of the innermost star that orbits it. The nuclear disk uses samples per population,
// the interior blend, the compact cluster's share and phase and the number of populations.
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
    cusp: f32,
    samples: f32,
    nuclearDetail: f32,
    clusterShare: f32,
    clusterPhase: f32,
    nuclearPopulations: f32,
    haloBlend: f32,
  };
  @group(0) @binding(0) var<uniform> frame: Frame;

  // Turns a direction in the galaxy's frame into one whose y runs along the hole's spin,
  // about the line where the disk crosses the galaxy's plane.
  fn toSpin(v: vec3f) -> vec3f {
    let k = cross(vec3f(-frame.axis.z, 0.0, frame.axis.x), v);
    let twice = cross(vec3f(-frame.axis.z, 0.0, frame.axis.x), k);
    return v + k + twice / max(1.0 + frame.axis.y, 1e-4);
  }

  fn fromSpin(v: vec3f) -> vec3f {
    let k = cross(vec3f(-frame.axis.z, 0.0, frame.axis.x), v);
    let twice = cross(vec3f(-frame.axis.z, 0.0, frame.axis.x), k);
    return v - k + twice / max(1.0 + frame.axis.y, 1e-4);
  }

  // Zoom is logarithmic. Fade across several doublings of the disk radius in CSS pixels.
  fn diskDetail() -> f32 {
    let radius = frame.diskRadius * frame.scale / (frame.lensDepth * frame.pixel);
    return smoothstep(log2(3.0), log2(83.0), log2(max(radius, 1.0)));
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

// Stars, nebulae and the central glow all see the same dust column up to their depth.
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
  // The last binding holds dust for the gas pass and orbital elements for the stellar passes.
  @group(1) @binding(8) var<storage, read> opacities: array<f32>;
  @group(1) @binding(8) var<storage, read> orbits: array<f32>;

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

  // Divide the luminosity of each population between its disk and the compact cluster.
  // The samples within each group share that light, independent of the camera distance.
  @vertex
  fn nuclearVertex(
    @builtin(vertex_index) index: u32,
    @builtin(instance_index) instance: u32,
  ) -> Varyings {
    var out: Varyings;
    let each = u32(ceil(frame.samples));
    let row = u32(frame.stars) + 5u * (instance / each);
    let particle = u32(orbits[row]);
    let age = ages[particle];
    let share = nuclearShare(particle, age);
    if (share <= 0.0) { return out; }

    let leaf = instance % each;
    let cluster = mixBits(u32(keys[particle]));
    let key = mixBits(cluster ^ ((leaf + 1u) * 2654435769u));
    var offset: vec3f;
    var weight: f32;
    var disk = 0.0;
    if (leaf < 8u) {
      // Resolve the cluster by its projected half-light radius in two-pixel blocks.
      // Keep the same orbits as three points split into eight.
      let blocks = clusterBlocks();
      let detail = smoothstep(14.0, 34.0, blocks);
      let resolved = frame.clusterShare * (1.0 - clusterGlow(blocks));
      weight = resolved * mix(sampleWeight(leaf, 3u), sampleWeight(leaf, 8u), detail);
      offset = clusterPoint(key);
    } else {
      let orbit = vec4f(orbits[row + 1u], orbits[row + 2u], orbits[row + 3u], orbits[row + 4u]);
      offset = orbitPoint(orbit, cluster, key, age);
      // Keep the disk's innermost orbits as fine as the compact cluster.
      disk = smoothstep(4.0 * clusterRadius, 12.0 * clusterRadius, length(offset));
      // Blend two normalized distributions so new orbits start dark and the disk keeps its light.
      let count = frame.samples - 8.0;
      let a = sampleWeight(leaf - 8u, u32(count));
      let b = sampleWeight(leaf - 8u, u32(count) + 1u);
      weight = (1.0 - frame.clusterShare) * mix(a, b, fract(count));
    }
    if (weight <= 0.0) { return out; }
    let hole = vec3f(frame.holeX, frame.holeY, frame.holeZ) * frame.lensDepth;
    let view = hole + (frame.view * vec4f(offset, 0.0)).xyz;
    if (view.z >= 0.0) { return out; }
    let at = 3u * particle;
    let tint = vec3f(lights[at], lights[at + 1u], lights[at + 2u]);
    let gain = nuclearGain(view);
    let light = starlight(tint, key, weight) * share * gain * gain;
    let clip = frame.projection * vec4f(view, 1.0);
    return placeStar(view, clip, light, key, cornerOf(index), disk);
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
    var center = vec3f(positions[at], positions[at + 1u], positions[at + 2u]);
    var tint = vec3f(lights[at], lights[at + 1u], lights[at + 2u]);
    var size = select(sizes[particle], layer.size, layer.size > 0.0);
    // A layer drawn from the columns of another kind of particle skips those that give it no light
    if (all(tint == vec3f(0.0))) {
      return out;
    }
    var key = mixBits(u32(keys[particle]));
    var nursery = vec3f(0.0);
    let age = ages[particle];
    let member = leaf / 4u;
    var share = 1.0;
    var diffuse = 0.0;
    if (star) {
      let depth = max(-(frame.view * vec4f(center, 1.0)).z, 1e-30);
      diffuse = fieldShare(age, depth);
      let nuclear = nuclearShare(particle, age);
      if (nuclear >= 1.0) { return out; }
      tint *= 1.0 - nuclear;
      share = lightShare(member, size * frame.scale / (frame.pixel * depth), age);
      if (share == 0.0) { return out; }
    }
    let radius = birthRadii[particle];
    let group = quarterKey(key, leaf % 4u);
    let association = scatter(group) * associationRadius(radius, age);
    center += association;
    if (star) {
      key = quarterKey(group, member);
      let visible = transmission(group, key, age);
      if (visible == 0.0) { return out; }
      // Birth offsets and relative velocities remain fixed for each member. Its position
      // depends on simulated age, even if several steps passed between snapshots.
      center += scatter(key) * min(0.1 * radius, 0.06);
      center += motion(key ^ 0xd26371acu) * size;
      let along = (roll(key, 0x27d4eb2fu) - 0.5) * sqrt(12.0);
      center += along * vec3f(drifts[at], drifts[at + 1u], drifts[at + 2u]);
      tint = starlight(tint, key, share) * (visible * (1.0 - diffuse));
      // Fixed photometric reference, independent of how far the stars have spread.
      size = starDiameter;
    } else {
      // The four pockets of ionized gas share a direction across the stellar nursery.
      nursery = normalize(scatter(key ^ 0x3f25c0b3u));
      let offset = nursery * (f32(leaf) - 1.5) * 0.065 * size;
      center += offset;
      let extent = max(radius, size);
      let region = association + offset;
      out.parent = vec4f(scatter(key) + frequency * region / extent, 0.5 * frequency * size / extent);
      key = group;
    }
    let corner = cornerOf(index);
    let view = frame.view * vec4f(center, 1.0);
    let nebulaRadius = select(0.5 * size, 0.0, star);
    if (view.z >= nebulaRadius) { return out; }
    let depth = max(-view.z, nebulaRadius);
    let clip = frame.projection * vec4f(view.xy, -depth, 1.0);
    let wanted = size * frame.scale / depth;
    out.corner = corner;
    out.depth = depth;
    if (star) {
      let across = wanted / (2.0 * frame.pixel);
      let light = tint * pow(min(across, 16.0), 2.0);
      return placeStar(view.xyz, clip, light, key, corner, 0.0);
    }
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
      // A distant point spills into adjacent blocks and four spikes. Cap the
      // brightness of the center and glare separately to preserve the star's color.
      let delta = blockAt(in.position.xy) - in.block;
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

// Flashes and unresolved galactic nuclei share the same grid as the stars.
const spriteCode = /* wgsl */ `
  ${frameCode}
  ${dustCode}
  struct Varyings {
    @builtin(position) position: vec4f,
    @location(0) color: vec3f,
    @location(1) depth: f32,
    @location(2) half: f32,
    @location(3) @interpolate(flat) block: vec2f,
    @location(4) @interpolate(flat) spikes: vec2f,
    @location(5) @interpolate(flat) nucleus: f32,
    @location(6) @interpolate(flat) visibility: f32,
  };

  @vertex
  fn vertexMain(
    @builtin(vertex_index) index: u32,
    @location(0) center: vec3f,
    @location(1) size: f32,
    @location(2) color: vec3f,
    @location(3) nucleus: f32,
  ) -> Varyings {
    let corner = cornerOf(index);
    var out: Varyings;
    // Sprites are placed from what the camera looks at, so they stay put as the camera closes to
    // within a fraction of a black hole's size, far finer than single precision holds far from
    // the galaxy's middle
    let view = vec4f((frame.view * vec4f(center, 0.0)).xyz - vec3f(0.0, 0.0, frame.distance), 1.0);
    if (view.z >= 0.0) { return out; }
    // A point's light falls as the square of its distance, and its spikes shrink with it. Within
    // forty kiloparsecs, about the first view, it shows in full
    let near = min(1.0, 40.0 / max(-view.z, 1e-3));
    out.half = size * 0.5 * near;
    out.color = color * near * near;
    out.nucleus = nucleus;
    out.spikes = diffraction(normalize(view.xyz).xy);
    let clip = frame.projection * view;
    out.block = blockOf(clip);
    out.depth = -view.z;
    if (nucleus > 0.5) {
      // Compress the rise in apparent brightness over the inner kiloparsec.
      let approach = smoothstep(0.0, 4.0, -log2(out.depth));
      out.half *= 1.0 + 0.35 * approach;
      out.color *= (1.0 + 2.0 * approach) * (1.0 - diskDetail());
      // The lens spreads light that reached the eye from the point itself.
      let uv = clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
      var through = luminance(throughDust(uv, out.depth, 0.0));
      if (frame.supply > 0.0 && out.color.r > 0.0) {
        // Follow the same ray as the gas pass, stopping at the nucleus.
        let distance = frame.lensDepth / frame.lensMass;
        let pixel = (out.block + 0.5) * 2.0 * frame.pixel;
        let ray = lensRay(pixel, distance);
        through *= 1.0 - traceInflow(ray, distance, dither(out.block), DiskHit()).a;
      }
      out.visibility = mix(smoothstep(0.12, 0.9, through), through, approach);
    }
    out.position = blockCorner(out.block, corner, ceil(out.half * 0.5), clip);
    return out;
  }

  @fragment
  fn fragmentMain(in: Varyings) -> Light {
    let delta = blockAt(in.position.xy) - in.block;
    let across = abs(delta) * 2.0;
    if (in.nucleus > 0.5) {
      // A hot core spills into a halo of its own color. Anchor its dither to the source.
      let r2 = dot(across, across) / max(in.half * in.half, 1e-6);
      let core = exp2(-260.0 * r2);
      let halo = exp2(-10.0 * r2);
      // Trade light between complementary Bayer patterns. Neighboring blocks
      // share a phase so one fleck brightens as the next one fades.
      let threshold = dither(delta);
      let grain = floor(4.0 * halo + threshold);
      let inverse = floor(4.0 * halo + (1.0 - threshold));
      let seed = scatter(pack2x16float(floor(delta * 0.5)));
      let zoom = log(frame.projection[1].y / in.depth) + frame.shimmerLag;
      let eye = (vec4f(0.0, 0.0, 1.0, 0.0) * frame.view).xyz;
      let lens = (7.0 + 3.0 * seed.x) * zoom + 16.0 * dot(eye, seed);
      let t = frame.viewTime * (4.0 + 2.0 * seed.x);
      let phase = sin(t + 6.283185 * seed.y + lens);
      let pattern = 0.25 * mix(grain, inverse, smoothstep(-0.25, 0.85, phase));
      // Stagger the four glints in each group by a quarter cycle.
      let stagger = 1.570796 * (delta.x + 2.0 * delta.y);
      let shimmer = 0.6 * sin(1.83 * t + 6.283185 * seed.z - lens + stagger);
      let flecks = pattern * (1.0 + (1.0 - halo * halo) * shimmer);
      let glow = 0.065 * mix(halo, flecks, 0.76);
      // Give the steady point a stylized 1.2 pc glow. Keep the peak fixed
      // and narrow the glow as the illuminated dust ring resolves.
      let pixels = frame.scale / (frame.pixel * in.depth);
      let limit = 0.32 * in.half / (1.0 + 0.25 * frame.dustRadius * pixels);
      let radius = min(0.0012 * pixels, limit);
      let q = dot(across, across) / (radius * radius);
      let wing = max(1.0 - 0.08 * q, 0.0) / (1.0 + q);
      let point = wing * wing;
      let light = in.color * (max(point, core * in.visibility) + glow * in.visibility);
      let lit = smoothstep(0.0, 0.8, luminance(in.color) * frame.exposure);
      let cover = 0.6 * point * lit * (1.0 - in.visibility);
      return Light(vec4f(0.0), vec4f(light, cover));
    }
    let along = min(across / max(in.half, 1e-3), vec2f(1.0));
    let core = exp(-dot(across, across) / 2.0);
    let spikes = (1.0 - along) * (1.0 - along) * exp(-2.0 * across.yx * across.yx);
    return split(in.color * min(core + 0.6 * dot(in.spikes, spikes), 1.0), 0.0, in.depth);
  }
`;

// The sky and the accretion flow share the same light rays at different resolutions.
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
    if (frame.diffuse > 0.0 || frame.nuclearPopulations > 0.0) {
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
    if (frame.heat <= 0.0) { return vec4f(sky, 1.0); }
    // Adjust to the bright nucleus and preserve stars crossing in front of it.
    let distance = frame.lensDepth / frame.lensMass;
    let near = frame.heat * (1.0 - smoothstep(12.0, 22.0, log(distance)));
    let starlight = smoothstep(0.45, 0.95, luminance(sky));
    let background = sky * (1.0 - 0.72 * near * (1.0 - starlight));
    var flow = textureLoad(inflow, vec2i(block), 0);
    if (frame.inside > 0.0) {
      // The central inflow is already tone mapped, so soften extinction in display space.
      let uvw = sightline(position.xy / frame.viewport, frame.lensDepth);
      let column = textureSampleLevel(sight, linear, uvw, 0.0).a;
      let through = mix(vec3f(1.0), exp(-0.24 * dustDepth(column, 1.5)), frame.inside);
      flow = vec4f(flow.rgb * through, flow.a * luminance(through));
    }
    return vec4f(mix(flow.rgb + (1.0 - flow.a) * background, sky, cover), 1.0);
  }
`;

// Each sprite is eight numbers in a row: position, size, color and shape.
export const SPRITE_STRIDE = 8;
export type SpriteBatch = { data: Float32Array; count: number; buffer: GPUBuffer };
// The sprite columns of a layer's particles, each uploaded from the table column of its name.
// Gas is uploaded as its state and how much of it still shows and a star with its age, and their
// light and dust are worked out from those on the GPU
type Columns = Record<
  'position' | 'light' | 'size' | 'key' | 'drift' | 'age' | 'birthRadius' | 'dust' | 'state' | 'fade',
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
      { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { viewDimension: '3d' } },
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
  const flowData = new Float16Array(FLOW_LENGTH);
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
      state: createColumn(capacity, kind === 'stars' ? 6 : kind === 'gas' ? 4 : 1),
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
            columns.age,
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

  const spriteModule = device.createShaderModule({
    code: spriteCode + lensCode + diskCode + inflowCode,
  });
  const spriteBatch = (): SpriteBatch => ({
    data: new Float32Array(64 * SPRITE_STRIDE),
    count: 0,
    buffer: device.createBuffer({
      size: 64 * SPRITE_STRIDE * 4,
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
    // The same stellar populations resolved into orbits near the nucleus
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
        module: device.createShaderModule({ code: frameCode + lensCode + volumeCode }),
        targets: [{ format: target.format }, { format: target.format }],
      },
    }),
    cloudGroup: device.createBindGroup({
      layout: cloudLayout,
      entries: [
        ...clouds,
        { binding: 3, resource: halo },
        { binding: 5, resource: dustTextures.density },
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
      flowData.set(field);
      device.queue.writeTexture(
        { texture: flow },
        flowData,
        { bytesPerRow: 8 * FLOW_SIZE, rowsPerImage: FLOW_SIZE },
        [FLOW_SIZE, FLOW_SIZE, FLOW_SIZE]
      );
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
    // Glows add their light before the lens bends it
    glowPipeline: device.createRenderPipeline({
      layout: device.createPipelineLayout({
        bindGroupLayouts: [frameLayout, null, pointPipeline.getBindGroupLayout(2)],
      }),
      vertex: {
        module: spriteModule,
        buffers: [
          {
            arrayStride: SPRITE_STRIDE * 4,
            stepMode: 'instance',
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32' },
              { shaderLocation: 2, offset: 16, format: 'float32x3' },
              { shaderLocation: 3, offset: 28, format: 'float32' },
            ],
          },
        ],
      },
      fragment: {
        module: spriteModule,
        targets: [target, target],
      },
      primitive: { topology: 'triangle-strip' },
    }),
    // How much light is scaled before it is mapped to the screen, set by the frontend
    exposure: 1 / 0.6,
    viewTime: 0,
    elapsed: 0,
    // Where the black hole that bends light is, and its mass as GM / c² in kiloparsecs, zero to
    // bend nothing
    lens: {
      x: 0,
      y: 0,
      z: 0,
      mass: 0,
      heat: 0,
      supply: 0,
      radius: 0,
      flux: 0,
      flowTime: 0,
      phase: 0,
      rotation: 0,
      orbits: 0,
      diskRadius: 0,
      dustRadius: 0,
      spin: [0, 0, 0],
      pattern: [0, 0, 0, 0],
      axis: [0, 1, 0],
      thin: 0,
      bondiRadius: 0,
      // Share of nuclear light in the compact cluster and its inner radius
      clusterShare: 0,
      clusterPhase: 0,
      cuspRadius: 0,
    },
    nucleus: 0,
    nuclearMass: 0,
    // What the camera looks at, which sprites are placed from
    origin: [0, 0, 0] as [number, number, number],
    glows: spriteBatch(),
  };
}

export type Renderer = Awaited<ReturnType<typeof createRenderer>>;

/** Adds a point of light to a batch, growing it when full. */
export function addSprite(
  renderer: Renderer,
  shape: 'flash' | 'nucleus',
  x: number,
  y: number,
  z: number,
  size: number,
  r: number,
  g: number,
  b: number,
  opacity: number
) {
  const batch = renderer.glows;
  if ((batch.count + 1) * SPRITE_STRIDE > batch.data.length) {
    const data = new Float32Array(batch.data.length * 2);
    data.set(batch.data);
    batch.data = data;
    batch.buffer.destroy();
    batch.buffer = renderer.device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
  }
  const at = batch.count++ * SPRITE_STRIDE;
  const { data } = batch;
  data[at] = x - renderer.origin[0];
  data[at + 1] = y - renderer.origin[1];
  data[at + 2] = z - renderer.origin[2];
  data[at + 3] = size;
  data[at + 4] = r * opacity;
  data[at + 5] = g * opacity;
  data[at + 6] = b * opacity;
  data[at + 7] = shape === 'nucleus' ? 1 : 0;
}

/** Puts the black hole in the camera's frame: its direction and its distance. */
function placeLens(renderer: Renderer, camera: Camera) {
  const { frameData, lens, origin } = renderer;
  const { view, orbit } = camera;
  // Into the camera's frame from what it looks at, as sprites are placed, with matrices stored
  // column by column
  const apart = [lens.x - origin[0], lens.y - origin[1], lens.z - origin[2]];
  const seen = [0, 0, -orbit[0]];
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 3; column++) seen[row] += view[column * 4 + row] * apart[column];
  }
  const distance = Math.hypot(seen[0], seen[1], seen[2]);
  frameData.set([seen[0] / distance, seen[1] / distance, seen[2] / distance], 37);
  frameData[40] = lens.mass;
  frameData[41] = distance;
  // The inner disk can still glow after the incoming gas thins out.
  const pixels = (lens.radius * frameData[34]) / (distance * frameData[36]);
  const flux = lens.flux * Math.min(1, Math.max(0, (pixels - 6) / 24));
  const disk = distance > 3 * lens.mass && distance < 1e11 * lens.mass;
  const volume = lens.supply > 1e-4 && distance > 9 * lens.mass && (disk || flux > 0.001);
  frameData[44] = disk || volume ? lens.heat : 0;
  frameData[46] = volume ? lens.supply : 0;
  frameData[47] = lens.radius;
  frameData.set(lens.spin, 48);
  frameData[51] = flux;
  frameData.set(lens.pattern, 52);
  frameData[56] = lens.phase;
  frameData[63] = lens.orbits;
  frameData[64] = lens.diskRadius;
  frameData[65] = lens.dustRadius;
  frameData[66] = lens.rotation;
  frameData.set(lens.axis, 72);
  frameData[75] = lens.thin;
  frameData[76] = lens.bondiRadius;
  frameData[77] = lens.cuspRadius;
}

// Fade over two octaves as the camera enters the central kiloparsec.
export function nuclearDetail(distance: number) {
  const t = Math.min(1, Math.max(0, -Math.log2(distance) / 2));
  return t * t * (3 - 2 * t);
}

// Reserve eight orbits per population for the compact cluster. From 160 to 80 pc
// resolve up to 50% more disk stars, keeping a fractional count for smooth zooms.
export function nuclearSamples(populations: number, distance: number) {
  if (!populations) return 0;
  const base = Math.max(16, Math.min(512, Math.floor(65536 / populations)));
  const t = Math.min(1, Math.max(0, (0.16 - distance) / 0.08));
  return base + (base - 8) * 0.5 * t * t * (3 - 2 * t);
}

/**
 * Lights the particles, draws their layers and the glows over them, bends and maps the light they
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
  placeLens(renderer, camera);
  const distance = camera.orbit[0];
  const nucleus = renderer.nucleus;
  const detail = nuclearDetail(distance);
  // Round the same float32 value as the shader so the instance strides agree.
  frameData[78] = detail ? nuclearSamples(nucleus, distance) : 0;
  const samples = Math.ceil(frameData[78]);
  frameData[79] = samples ? detail : 0;
  frameData[80] = renderer.lens.clusterShare;
  frameData[81] = renderer.lens.clusterPhase;
  frameData[82] = layers.stars.visible && samples ? nucleus : 0;
  const dark = layers.darkMatter;
  const showDark = dark.visible && dark.count > 0;
  const span = (distance * Math.min(canvas.width, canvas.height)) / frameData[34];
  const blend = showDark ? haloBlend(span) : 0;
  frameData[83] = blend;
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
  device.queue.writeBuffer(renderer.frameBuffer, 0, frameData);
  if (renderer.glows.count > 0) {
    const { glows } = renderer;
    device.queue.writeBuffer(glows.buffer, 0, glows.data, 0, glows.count * SPRITE_STRIDE);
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

  if (frameData[68] > 0 || frameData[82] > 0) {
    const field = encoder.beginRenderPass(light.fieldPass);
    field.setPipeline(renderer.fieldPipeline);
    field.setBindGroup(0, renderer.frameGroup);
    field.setBindGroup(1, layers.stars.group);
    field.setBindGroup(2, light.dustGroup);
    field.draw(4, layers.stars.count + Math.ceil(frameData[82] / CLUSTER_BATCH_SIZE));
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
    pass.draw(4, nucleus * samples);
  }
  if (renderer.glows.count > 0) {
    pass.setPipeline(renderer.glowPipeline);
    pass.setVertexBuffer(0, renderer.glows.buffer);
    pass.draw(4, renderer.glows.count);
  }
  pass.end();

  if (frameData[44] > 0 || frameData[59] > 0) {
    if (frameData[59] > 0) renderer.shapeHalo(encoder);
    const volume = encoder.beginRenderPass(light.volumePass);
    volume.setPipeline(renderer.volumePipeline);
    volume.setBindGroup(0, renderer.frameGroup);
    volume.setBindGroup(1, renderer.cloudGroup);
    volume.draw(3);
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
  renderer.glows.count = 0;
}
