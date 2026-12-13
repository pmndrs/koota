import { DARK_MATTER_COUNT, GAS_COUNT } from '../../cosmos/config';
import { diskCode } from './accretion-disk';
import type { Camera } from './camera';

// What every shader sees each frame: the camera's matrices, the canvas size in pixels, how many
// pixels a kiloparsec spans one unit in front of the camera, the largest a point may grow and how
// many pixels make one of the page's, so pixel sizes look the same on any screen. Then the black
// hole: its direction from the camera, its mass as the length GM / c² in kiloparsecs, zero when
// nothing bends light, and its distance. Then how much the light is scaled before it is mapped to
// the screen, how far the camera is from what it looks at, and the disk's heat and time in seconds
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
    diskTime: f32,
  };
  @group(0) @binding(0) var<uniform> frame: Frame;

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

// Each particle is a quad facing the camera with its own color. The colors add up where particles
// overlap, the way light does. Gas is a soft round glow with a set size in kiloparsecs, at least a
// pixel or so across. Dark matter is a hard square that stands for much matter, so a square that
// grows past eight of the page's pixels breaks into four half as wide, scattered about it, and each
// of those again, three times over. A star cluster breaks the same way from four pixels, but into
// stars. A star is a point however near the camera comes, so it stays one block and is told from
// the rest by its light, as through a telescope. A bright one spills into a glare around it, and
// the brightest show the four spikes a mirror's supports spread a point into. Gas and its dust
// are drawn together first, so the dust can dim and redden stars and nebulae behind it
const pointCode = /* wgsl */ `
  ${frameCode}
  // Size is what every particle of the layer measures across, or zero where each has its own
  struct Layer { smallest: f32, sharpness: f32, shape: f32, leaves: f32, size: f32 };
  @group(1) @binding(0) var<uniform> layer: Layer;
  // A particle's sprite, one array for each of its columns: where it is, its light, its size,
  // the number that stays with it or for gas how much its dust dims, and how far it has drifted
  @group(1) @binding(1) var<storage, read> positions: array<f32>;
  @group(1) @binding(2) var<storage, read> lights: array<f32>;
  @group(1) @binding(3) var<storage, read> sizes: array<f32>;
  @group(1) @binding(4) var<storage, read> details: array<f32>;
  @group(1) @binding(5) var<storage, read> drifts: array<f32>;
  @group(2) @binding(0) var dust: texture_2d<f32>;

  struct Varyings {
    @builtin(position) position: vec4f,
    @location(0) tint: vec3f,
    @location(1) corner: vec2f,
    @location(2) depth: f32,
    @location(3) @interpolate(flat) block: vec2f,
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
  fn throughDust(block: vec2f, depth: f32) -> vec3f {
    let sums = textureLoad(dust, clamp(vec2i(block), vec2i(0), vec2i(textureDimensions(dust)) - 1), 0);
    if (sums.x < 1e-4) {
      return vec3f(1.0);
    }
    let mean = sums.y / sums.x;
    let spread = sqrt(max(sums.z / sums.x - mean * mean, 1e-4));
    let nearer = smoothstep(mean - 2.0 * spread, mean + 2.0 * spread, pastFocus(depth));
    return exp(-sums.x * nearer * vec3f(0.85, 1.0, 1.25));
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

  // The key of one quarter of a broken square
  fn quarterKey(key: u32, quarter: u32) -> u32 {
    return mixBits(key ^ ((quarter + 1u) * 2654435769u));
  }

  // A number from 0 to 1, the same every frame for the same key and salt
  fn roll(key: u32, salt: u32) -> f32 {
    return f32(mixBits(key ^ salt)) / 4294967295.0;
  }

  // How a quarter's light weighs against its siblings, mostly little and now and then a lot, as a
  // few bright stars outshine the many faint ones around them
  fn weigh(key: u32) -> f32 {
    return pow(roll(key, 0x85ebca6bu), 3.0) + 0.002;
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
    let star = layer.shape > 1.5;
    var center = vec3f(positions[at], positions[at + 1u], positions[at + 2u]);
    var tint = vec3f(lights[at], lights[at + 1u], lights[at + 2u]);
    var size = select(sizes[particle], layer.size, layer.size > 0.0);
    // A layer drawn from the columns of another kind of particle skips those that give it no light
    if (all(tint == vec3f(0.0))) {
      return out;
    }
    if (leaves > 1u) {
      // How many times the square has halved, none up to eight of the page's pixels across and
      // three by sixty four, or half those for stars. Its leaves are numbered by the quarter they
      // take at each halving, two bits a level, so the leaves of a quarter not yet broken share a
      // place and the first of them draws it with their light while the rest draw nothing
      let wide = size * frame.scale / max(-(frame.view * vec4f(center, 1.0)).z, 1e-30);
      let level = clamp(log2(wide / (select(8.0, 4.0, star) * frame.pixel)), 0.0, 3.0);
      let broken = u32(ceil(level));
      if ((leaf & ((1u << (2u * (3u - broken))) - 1u)) != 0u) {
        return out;
      }
      // Each quarter moves out from its parent's middle as the parent breaks, so the square
      // splits apart rather than jumps. A square's quarters stay near it. A cluster's stars spread
      // nearly as far at each level, so they fill it rather than bunch in fours. Each takes an
      // uneven share of its parent's light and turns a little redder or bluer than it. Star colors
      // are faint next to the gas's glow, so a cluster's color is shown two and a half times as far
      // from white as it is. Its brightest stars are shown further still and its faintest less, as
      // the blue giants of a young cluster and the red giants of an old one outshine the rest.
      // A cluster's stars also drift apart along its path, as far as the drift packed with it,
      // half of what is left at each level, so an old cluster is a streak of the field's stars
      // rather than a knot
      var key = mixBits(u32(details[particle]));
      var offset = vec3f(0.0);
      var along = 0.0;
      var share = 1.0;
      var hue = 2.5;
      var warmth = 0.0;
      for (var j = 1u; j <= broken; j++) {
        var siblings = 0.0;
        for (var quarter = 0u; quarter < 4u; quarter++) {
          siblings += weigh(quarterKey(key, quarter));
        }
        key = quarterKey(key, (leaf >> (2u * (3u - j))) & 3u);
        share *= weigh(key) / siblings;
        let opening = clamp(level - f32(j - 1u), 0.0, 1.0);
        hue = mix(hue, clamp(2.5 + 0.5 * log2(share * exp2(2.0 * f32(j))), 1.0, 4.0), opening);
        warmth = mix(warmth, 0.4 * roll(key, 0xc2b2ae35u) - 0.2, opening);
        offset += scatter(key) * size * select(1.5 * exp2(-f32(j)), exp2(-0.5 * f32(j)), star) * opening;
        along += (2.0 * roll(key, 0x27d4eb2fu) - 1.0) * exp2(-f32(j)) * opening;
      }
      center += offset + along * vec3f(drifts[at], drifts[at + 1u], drifts[at + 2u]);
      if (star) {
        // The color changes and the brightness stays
        let bright = max(luminance(tint), 1e-12);
        let color = max(mix(vec3f(1.0), tint / bright, hue) * vec3f(1.0 + warmth, 1.0, 1.0 - warmth), vec3f(0.05));
        tint = share * bright * color / luminance(color);
      } else {
        size *= exp2(-level);
        tint /= f32(1u << (2u * broken));
      }
    }
    let corner = cornerOf(index);
    let view = frame.view * vec4f(center, 1.0);
    let clip = frame.projection * view;
    let wanted = size * frame.scale / -view.z;
    out.corner = corner;
    out.depth = -view.z;
    if (star) {
      // A star's light is its share of its cluster's, which grows as the square of how near the
      // cluster is, as a point's does, until the cluster has broken fully at sixteen blocks across.
      // From there it holds, as through a telescope, which spreads stars apart without brightening
      // them, so a close view keeps its faint stars among the bright
      let across = wanted / (2.0 * frame.pixel);
      out.block = blockOf(clip);
      out.tint = tint * pow(min(across, 16.0), 2.0) * throughDust(out.block, out.depth);
      // How many blocks out its spikes and its glare still show, twelve at most
      let lit = luminance(out.tint) * frame.exposure;
      let spikes = ceil(log2(lit / 15.0));
      let glare = floor(sqrt(max(log(lit / 0.15) / log(6.0), 0.0)));
      out.position = blockCorner(out.block, corner, clamp(max(spikes, glare), 0.0, 12.0), clip);
      return out;
    }
    let placed = placeQuad(clip, corner, wanted, layer.smallest);
    out.position = placed.position;
    out.tint = tint * placed.kept;
    // A nebula is dimmed by the dust in front of its middle
    if (layer.shape < 0.5) {
      out.tint *= throughDust(blockOf(clip), out.depth);
    }
    return out;
  }

  // Gas emission and dust have the same profile. Sample it once per block and accumulate
  // both paths of the light along with the dust moments used to dim stars.
  struct GasVaryings {
    @builtin(position) position: vec4f,
    @location(0) corner: vec2f,
    @location(1) @interpolate(flat) behind: vec4f,
    @location(2) @interpolate(flat) front: vec4f,
    @location(3) @interpolate(flat) moments: vec3f,
  };

  struct GasLight {
    @location(0) behind: vec4f,
    @location(1) front: vec4f,
    @location(2) moments: vec4f,
  };

  @vertex
  fn gasVertex(
    @builtin(vertex_index) index: u32,
    @builtin(instance_index) instance: u32,
  ) -> GasVaryings {
    let at = 3u * instance;
    let view = frame.view * vec4f(positions[at], positions[at + 1u], positions[at + 2u], 1.0);
    let corner = cornerOf(index);
    let placed = placeQuad(frame.projection * view, corner, sizes[instance] * frame.scale / -view.z, layer.smallest);
    let tint = vec3f(lights[at], lights[at + 1u], lights[at + 2u]);
    // The glow averages 0.179 over its square. Normalize it so the column holds all the dust.
    let thickness = details[instance] * placed.kept / 0.179;
    let light = split(tint * placed.kept, thickness, -view.z);
    let past = pastFocus(-view.z);
    let moments = thickness * vec3f(1.0, past, past * past);
    return GasVaryings(placed.position, corner, light.behind, light.front, moments);
  }

  fn glow(corner: vec2f) -> f32 {
    let r2 = dot(corner, corner);
    if (r2 > 1.0) {
      discard;
    }
    return exp(-r2 * layer.sharpness) * (1.0 - r2);
  }

  @fragment
  fn gasFragment(in: GasVaryings) -> GasLight {
    let weight = glow(in.corner);
    return GasLight(in.behind * weight, in.front * weight, vec4f(in.moments * weight, 0.0));
  }

  @fragment
  fn fragmentMain(in: Varyings) -> Light {
    if (layer.shape > 1.5) {
      // A star's own block shows its light. The glare around it falls to a sixth with each block
      // of distance squared, and the spikes along each axis start at a hundredth and halve with
      // each block. Whatever would show fainter than 0.15 on the screen is left out, so a faint
      // star is one crisp block and a brighter one grows block by block. The block shows no
      // brighter than 2 and the glare than 0.8, past which any color washes out to white, so a
      // bright star keeps the color of its age
      let apart = abs(blockAt(in.position.xy) - in.block);
      let r2 = dot(apart, apart);
      let glare = pow(6.0, -r2);
      let spike = select(0.0, 0.01 * exp2(1.0 - max(apart.x, apart.y)), min(apart.x, apart.y) < 0.5);
      let lit = luminance(in.tint) * frame.exposure;
      let spilled = min(max(max(glare, spike) - 0.15 / max(lit, 1e-6), 0.0), 0.8 / max(lit, 1e-6));
      return split(in.tint * select(spilled, min(1.0, 2.0 / max(lit, 1e-6)), r2 < 0.5), 0.0, in.depth);
    }
    if (layer.shape > 0.5) {
      return split(in.tint, 0.0, in.depth);
    }
    return split(in.tint * glow(in.corner), 0.0, in.depth);
  }
`;

// Points of light are quads facing the camera, sized in the page's pixels, with the four thin
// spikes a telescope's mirror supports spread a bright star into. They are drawn in blocks, as
// the stars are
const spriteCode = /* wgsl */ `
  ${frameCode}
  struct Varyings {
    @builtin(position) position: vec4f,
    @location(0) color: vec3f,
    @location(1) depth: f32,
    @location(2) half: f32,
    @location(3) @interpolate(flat) block: vec2f,
  };

  @vertex
  fn vertexMain(
    @builtin(vertex_index) index: u32,
    @location(0) center: vec3f,
    @location(1) size: f32,
    @location(2) color: vec4f,
  ) -> Varyings {
    let corner = cornerOf(index);
    var out: Varyings;
    // Sprites are placed from what the camera looks at, so they stay put as the camera closes to
    // within a fraction of a black hole's size, far finer than single precision holds far from
    // the galaxy's middle
    let view = vec4f((frame.view * vec4f(center, 0.0)).xyz - vec3f(0.0, 0.0, frame.distance), 1.0);
    // A point's light falls as the square of its distance, and its spikes shrink with it. Within
    // forty kiloparsecs, about the first view, it shows in full
    let near = min(1.0, 40.0 / max(-view.z, 1e-3));
    out.half = size * 0.5 * near;
    out.color = color.rgb * color.a * near * near;
    let clip = frame.projection * view;
    out.block = blockOf(clip);
    out.position = blockCorner(out.block, corner, ceil(out.half * 0.5), clip);
    out.depth = -view.z;
    return out;
  }

  // A core about two pixels across and a spike along each axis about one pixel thick, both
  // measured in the page's pixels from the middle of each block, the spikes fading toward their tips
  @fragment
  fn fragmentMain(in: Varyings) -> Light {
    let across = abs(blockAt(in.position.xy) - in.block) * 2.0;
    let along = min(across / max(in.half, 1e-3), vec2f(1.0));
    let core = exp(-dot(across, across) / 2.0);
    let spikes = (1.0 - along.x) * (1.0 - along.x) * exp(-across.y * across.y * 2.0)
      + (1.0 - along.y) * (1.0 - along.y) * exp(-across.x * across.x * 2.0);
    return split(in.color * min(core + 0.6 * spikes, 1.0), 0.0, in.depth);
  }
`;

// Light adds up in linear color in half float targets, which can hold far more than white. This
// pass bends the light from behind the black hole, adds the light from in front, exposes it, maps
// it to what a screen shows and encodes it as sRGB. Lit gas is then shown in a few coarse steps
// blended by an ordered dither, while the dark stays smooth, so light looks crunchy and shadow soft
const toneCode = /* wgsl */ `
  ${frameCode}
  @group(1) @binding(0) var behind: texture_2d<f32>;
  @group(1) @binding(1) var front: texture_2d<f32>;
  @group(1) @binding(2) var gasBehind: texture_2d<f32>;
  @group(1) @binding(3) var gasFront: texture_2d<f32>;
  @group(1) @binding(4) var linear: sampler;

  // The fraction of light that escapes a mixture of emitters and absorbers. Near zero,
  // use the first two terms of the series to keep faint glows accurate.
  fn transmission(depth: f32) -> f32 {
    if (depth < 1e-2) {
      return 1.0 - 0.5 * depth;
    }
    return (1.0 - exp(-depth)) / depth;
  }

  // Gas absorbs its own light until its brightness levels off at 0.25. The dust in
  // alpha dims it further. Starlight has already passed through its foreground dust.
  fn gasLight(gas: vec4f) -> vec3f {
    return gas.rgb * (transmission(luminance(gas.rgb) / 0.25) * transmission(gas.a));
  }

  // Folds a coordinate back into 0 to size, as if the screen were mirrored at its edges
  fn mirror(at: vec2f, size: vec2f) -> vec2f {
    let wrapped = at - 2.0 * size * floor(at / (2.0 * size));
    return min(wrapped, 2.0 * size - wrapped);
  }

  // The sky and disk share the same light rays, sampled at different resolutions. From a camera
  // x away, a ray at θ to the black hole passes at b = x sin θ / √(1 - 2 / x) in units of GM / c².
  const shadowRadius = 5.196;
  struct LensRay { hole: vec3f, along: f32, side: vec3f, b: f32 };

  fn lensRay(pixel: vec2f, x: f32) -> LensRay {
    let offset = (pixel - frame.viewport * 0.5) * vec2f(1.0, -1.0);
    let d = normalize(vec3f(offset, -frame.scale));
    let hole = vec3f(frame.holeX, frame.holeY, frame.holeZ);
    let along = dot(d, hole);
    let side = d - hole * along;
    return LensRay(hole, along, side, x * length(side) / sqrt(1.0 - 2.0 / x));
  }

  ${diskCode}

  // The pixel a pixel's light came from past the black hole, and one when any light came, zero
  // when the black hole swallowed it. A ray passing b from a black
  // hole is bent by about 4 / b + 15π / 4b² + 128 / 3b³ far out, and near the light ring at
  // b = 3√3 by -ln(b / 3√3 - 1) - 0.40, Bozza 2002, so it is taken as the larger. A ray aimed
  // nearer than the light ring falls in, which shows as a shadow. Only the share (1 + cos θ) / 2
  // of its bending lies ahead of the camera. The screen mirrored at its edges stands in for the
  // sky out of view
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
    let b = ray.b;
    if (b <= shadowRadius) {
      return vec3f(pixel, 0.0);
    }
    let weak = 4.0 / b + 11.781 / (b * b) + 42.667 / (b * b * b);
    let strong = -log(b / shadowRadius - 1.0) - 0.4002;
    let seen = atan2(length(ray.side), ray.along) - max(weak, strong) * (1.0 + ray.along) * 0.5;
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
    let glow = gasLight(textureSampleLevel(gasBehind, linear, bent.xy / frame.viewport, 0.0)) * bent.z
      + gasLight(textureSampleLevel(gasFront, linear, position.xy / frame.viewport, 0.0));
    let light = glow + textureLoad(behind, vec2i(bent.xy), 0).rgb * bent.z
      + textureLoad(front, vec2i(position.xy), 0).rgb;
    let color = encode(aces(light * frame.exposure));
    // Fewer steps of brightness the brighter the gas, from smooth in the dark to a handful in the
    // light. Stars and glows stay solid, so only pixels whose light is mostly gas step. Only the
    // brightness steps, so the color keeps its hue
    let brightness = luminance(color);
    let gas = smoothstep(0.6, 1.0, luminance(glow) / max(luminance(light), 1e-6));
    let steps = mix(64.0, 5.0, smoothstep(0.12, 0.5, brightness) * gas);
    // Each block of two by two of the page's pixels rounds up or down by its place in a 4 by 4
    // Bayer matrix
    let bayer = array(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
    let block = blockAt(position.xy);
    let place = vec2u(block) % 4u;
    let threshold = (bayer[place.y * 4u + place.x] + 0.5) / 16.0;
    let stepped = floor(brightness * steps + threshold) / steps;
    let sky = min(color * stepped / max(brightness, 1e-4), vec3f(1.0));
    return vec4f(accretionDisk((block + 0.5) * 2.0 * frame.pixel, threshold, sky), 1.0);
  }
`;

// Each sprite is eight numbers in a row: its position, its size, its color and opacity
export const SPRITE_STRIDE = 8;
export type SpriteBatch = { data: Float32Array; count: number; buffer: GPUBuffer };
// The sprite columns of a layer's particles, each uploaded from the table column of its name,
// but for detail, which takes the key of a particle that breaks apart and the dust of gas
type Columns = Record<'position' | 'light' | 'size' | 'detail' | 'drift', GPUBuffer>;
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

export async function createRenderer(canvas: HTMLCanvasElement) {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('This browser has no WebGPU');
  const device = await adapter.requestDevice();
  const context = canvas.getContext('webgpu')!;
  const screen = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format: screen, alphaMode: 'opaque' });
  const target = { format: 'rgba16float', blend: additive } as const;

  // The uniform struct ends on a 16 byte boundary
  const frameData = new Float32Array(48);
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
      ...[1, 2, 3, 4, 5].map((binding) => ({
        binding,
        visibility: GPUShaderStage.VERTEX,
        buffer: { type: 'read-only-storage' as const },
      })),
    ],
  });

  const pointModule = device.createShaderModule({ code: pointCode });
  const pointPipeline = device.createRenderPipeline({
    layout: device.createPipelineLayout({
      bindGroupLayouts: [
        frameLayout,
        layerLayout,
        device.createBindGroupLayout({
          entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, texture: {} }],
        }),
      ],
    }),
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

  function createColumns(capacity: number): Columns {
    return {
      position: createColumn(capacity, 3),
      light: createColumn(capacity, 3),
      size: createColumn(capacity, 1),
      detail: createColumn(capacity, 1),
      drift: createColumn(capacity, 3),
    };
  }

  /**
   * A layer draws the particles its columns hold. Given a size, every particle measures that
   * across in kiloparsecs instead of its own.
   */
  function createLayer(
    columns: Columns,
    shape: 'glow' | 'square' | 'star',
    smallest = 0,
    sharpness = 0,
    size = 0
  ): PointLayer {
    // A square or a cluster of stars breaks into up to sixty four
    const leaves = shape === 'glow' ? 1 : 64;
    const uniforms = device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(
      uniforms,
      0,
      new Float32Array([smallest, sharpness, ['glow', 'square', 'star'].indexOf(shape), leaves, size])
    );
    return {
      columns,
      group: device.createBindGroup({
        layout: layerLayout,
        entries: [
          { binding: 0, resource: { buffer: uniforms } },
          ...[columns.position, columns.light, columns.size, columns.detail, columns.drift].map(
            (buffer, i) => ({ binding: i + 1, resource: { buffer } })
          ),
        ],
      }),
      count: 0,
      leaves,
      visible: true,
    };
  }

  // Each initial gas particle can become one star cluster
  const stars = createColumns(GAS_COUNT);

  const spriteModule = device.createShaderModule({ code: spriteCode });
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
          ],
        }),
      ],
    }),
    vertex: { module: toneModule },
    fragment: { module: toneModule, targets: [{ format: screen }] },
  });

  const linear = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });

  // Keep views and attachments for the life of the textures. Gas and dust share one texel
  // per dither block. Stars and the other points keep the full resolution of the canvas.
  function createTargets(width: number, height: number, columns: number, rows: number) {
    const textures: GPUTexture[] = [];
    function view(w: number, h: number) {
      const texture = device.createTexture({
        size: [w, h],
        format: target.format,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      textures.push(texture);
      return texture.createView();
    }
    const points = [view(width, height), view(width, height)];
    const gas = [view(columns, rows), view(columns, rows)];
    const dust = view(columns, rows);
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
      gasPass: { colorAttachments: [...gas, dust].map(attachment) },
      pointPass: { colorAttachments: points.map(attachment) },
      dustGroup: device.createBindGroup({
        layout: pointPipeline.getBindGroupLayout(2),
        entries: [{ binding: 0, resource: dust }],
      }),
      group: device.createBindGroup({
        layout: tonePipeline.getBindGroupLayout(1),
        entries: [...points, ...gas, linear].map((resource, binding) => ({ binding, resource })),
      }),
      destroy() {
        for (const texture of textures) texture.destroy();
      },
    };
  }

  return {
    canvas,
    device,
    tonePipeline,
    createTargets,
    light: null as ReturnType<typeof createTargets> | null,
    context,
    frameBuffer,
    frameGroup,
    frameData,
    pointPipeline,
    gasPipeline: device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout, layerLayout] }),
      vertex: { module: pointModule, entryPoint: 'gasVertex' },
      fragment: {
        module: pointModule,
        entryPoint: 'gasFragment',
        targets: [target, target, target],
      },
      primitive: { topology: 'triangle-strip' },
    }),
    layers: {
      darkMatter: createLayer(createColumns(DARK_MATTER_COUNT), 'square', 1.5),
      // Three samples across even a distant cloud keep it visible as it moves between texels.
      gas: createLayer(createColumns(GAS_COUNT), 'glow', 6, 3),
      // The ionized gas around each young cluster, drawn from the stars' columns with the light
      // of their nebulae in place of their own, each 0.8 kiloparsecs across
      nebulae: createLayer({ ...stars, light: createColumn(GAS_COUNT, 3) }, 'glow', 1, 3, 0.8),
      stars: createLayer(stars, 'star'),
    },
    // Glows add their light before the lens bends it
    glowPipeline: device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameLayout] }),
      vertex: {
        module: spriteModule,
        buffers: [
          {
            arrayStride: SPRITE_STRIDE * 4,
            stepMode: 'instance',
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32' },
              { shaderLocation: 2, offset: 16, format: 'float32x4' },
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
    // Where the black hole that bends light is, and its mass as GM / c² in kiloparsecs, zero to
    // bend nothing
    lens: { x: 0, y: 0, z: 0, mass: 0, heat: 0, time: 0 },
    // What the camera looks at, which sprites are placed from
    origin: [0, 0, 0] as [number, number, number],
    glows: spriteBatch(),
  };
}

export type Renderer = Awaited<ReturnType<typeof createRenderer>>;

/** Adds a point of light to a batch, growing it when full. */
export function addSprite(
  renderer: Renderer,
  batch: SpriteBatch,
  x: number,
  y: number,
  z: number,
  size: number,
  r: number,
  g: number,
  b: number,
  opacity: number
) {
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
  data[at + 4] = r;
  data[at + 5] = g;
  data[at + 6] = b;
  data[at + 7] = opacity;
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
}

/**
 * Draws the particle layers and the glows over them, bends and maps the light they add up to onto
 * the screen.
 */
export function draw(renderer: Renderer, camera: Camera) {
  const { device, canvas, frameData, layers } = renderer;
  frameData.set(camera.projection, 0);
  frameData.set(camera.view, 16);
  frameData[32] = canvas.width;
  frameData[33] = canvas.height;
  frameData[34] = canvas.height / (2 * Math.tan(camera.fov / 2));
  // The largest point WebGL drew, so the hot halo's wide particles fade into a haze the same way
  frameData[35] = 511;
  frameData[36] = canvas.width / canvas.clientWidth;
  placeLens(renderer, camera);
  frameData[42] = renderer.exposure;
  frameData[43] = camera.orbit[0];
  frameData[44] = renderer.lens.heat;
  frameData[45] = renderer.lens.time;
  device.queue.writeBuffer(renderer.frameBuffer, 0, frameData);
  if (renderer.glows.count > 0) {
    const { glows } = renderer;
    device.queue.writeBuffer(glows.buffer, 0, glows.data, 0, glows.count * SPRITE_STRIDE);
  }

  const columns = Math.ceil(canvas.clientWidth / 2);
  const rows = Math.ceil(canvas.clientHeight / 2);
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
  const gas = encoder.beginRenderPass(light.gasPass);
  if (layers.gas.visible && layers.gas.count > 0) {
    gas.setPipeline(renderer.gasPipeline);
    gas.setBindGroup(0, renderer.frameGroup);
    gas.setBindGroup(1, layers.gas.group);
    gas.draw(4, layers.gas.count);
  }
  gas.end();

  const pass = encoder.beginRenderPass(light.pointPass);
  pass.setBindGroup(0, renderer.frameGroup);
  pass.setBindGroup(2, light.dustGroup);
  pass.setPipeline(renderer.pointPipeline);
  for (const layer of [layers.darkMatter, layers.nebulae, layers.stars]) {
    if (!layer.visible || layer.count === 0) continue;
    pass.setBindGroup(1, layer.group);
    pass.draw(4, layer.count * layer.leaves);
  }
  if (renderer.glows.count > 0) {
    pass.setPipeline(renderer.glowPipeline);
    pass.setVertexBuffer(0, renderer.glows.buffer);
    pass.draw(4, renderer.glows.count);
  }
  pass.end();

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
  device.queue.submit([encoder.finish()]);
  renderer.glows.count = 0;
}
