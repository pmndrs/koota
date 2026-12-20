struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

struct Material {
  time: f32,
  pattern: f32,
  tilt: vec2f,
  base: vec3f,
  aspect: f32,
  highlight: vec3f,
}
@group(0) @binding(0) var<uniform> material: Material;

@vertex
fn vertex(@builtin(vertex_index) index: u32) -> Vertex {
  let uv = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  return Vertex(vec4f(uv * 2.0 - 1.0, 0.0, 1.0), uv);
}

fn hash(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

fn noise(p: vec2f) -> f32 {
  let cell = floor(p);
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(cell), hash(cell + vec2f(1, 0)), w.x),
             mix(hash(cell + vec2f(0, 1)), hash(cell + vec2f(1)), w.x), w.y);
}

fn dye(amount: f32) -> vec3f {
  return mix(material.base, material.highlight, amount);
}

// Slow currents fold the bands while a brighter seam travels through them.
fn agate(p: vec2f) -> vec3f {
  let t = material.time;
  let current = vec2f(sin(t * 0.43 + p.y * 4.0), cos(t * 0.32 - p.x * 4.0));
  let warp = vec2f(noise(p * 3.2 + 8.0 + 0.32 * current),
                   noise(p * 4.0 + 13.0 - 0.26 * current.yx));
  let vein = p.x * 2.8 - p.y * 1.4 + noise(p * 3.1 + warp * 2.5) * 1.8;
  let strata = vein * 16.0 + noise(p * 21.0) * 0.28;
  let band = 0.5 + 0.5 * cos(strata);
  let seam = 1.0 - smoothstep(0.025, 0.15, abs(sin(strata * 1.5 - t * 0.55)));
  return dye(0.06 + 0.40 * band * band + 0.43 * seam) * (0.79 + 0.22 * noise(p * 6.0));
}

// A diffuse diagonal streak is refracted differently by each vertical flute.
fn glass(p: vec2f, light: f32) -> vec3f {
  let ridge = fract(p.x * 19.0);
  let lens = sin(ridge * 3.14159);
  let wave = cos(p.x * 5.0 - material.time * 0.84);
  let streak = p.y - 0.34 - p.x * 0.65 - lens * 0.17 - wave * 0.28 - light * 0.15;
  let caustic = exp(-streak * streak * 49.0);
  let edge = exp(-abs(ridge - 0.16 - light * 0.05) * 18.0);
  return dye(0.02 + 0.34 * lens + 0.58 * caustic + 0.22 * edge) * (0.86 + 0.14 * lens);
}

// Alternating floats expose the warp and weft of a fine diagonal twill.
fn twill(p: vec2f) -> vec3f {
  let fold = p.y * 6.0 + p.x * 3.0 - material.time * 0.86;
  let drape = p + vec2f(0.024 * sin(fold), 0.014 * sin(fold * 2.0 + p.x));
  let yarn = drape * 57.0 + 0.065 * sin(drape.yx * 53.0);
  let cell = floor(yarn);
  let warp = fract((cell.x + cell.y) * 0.25) < 0.5;
  let across = select(fract(yarn.y), fract(yarn.x), warp);
  let thread = sin(across * 3.14159);
  let nap = noise(vec2f(cell.x * 3.0, p.y * 6.0));
  return dye(0.16 + 0.28 * thread + 0.14 * nap + select(0.0, 0.17, warp))
    * (0.74 + 0.26 * thread) * (0.93 + 0.13 * cos(fold));
}

// Two engraved line families form interference patterns on violet stock.
fn engraving(p: vec2f, light: f32) -> vec3f {
  let t = material.time;
  let wave = sin(p.y * 5.0 + p.x * 2.4) * 0.16 + sin(p.y * 11.0) * 0.033;
  let a = abs(sin((p.x + wave + p.y * 0.25) * 118.0 + 2.2 * sin(p.y * 5.0 - t * 0.74)));
  let b = abs(sin((p.x - wave * 0.77 - p.y * 0.20) * 108.0 + 2.8 * cos(p.x * 4.0 + t * 0.59)));
  let glint = 0.50 + 0.50 * cos(p.x * 4.0 - p.y * 3.0 + light);
  return dye(0.04 + 0.52 * (1.0 - smoothstep(0.06, 0.47, a)) * glint
    + 0.34 * (1.0 - smoothstep(0.05, 0.41, b)));
}

// The two nearest grain centers define each mineral facet and its pale seam.
fn mineral(p: vec2f, light: f32) -> vec3f {
  let q = p * vec2f(8.0, 5.0) + 0.11 * noise(p * 18.0);
  let cell = floor(q);
  var nearest = 9.0;
  var second = 9.0;
  var grain = 0.0;
  var normal = vec2f(0);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let offset = vec2f(f32(x), f32(y));
      let id = cell + offset;
      let seed = vec2f(hash(id), hash(id + 23.7));
      let site = 0.22 + 0.56 * seed + 0.16 * sin(material.time * 0.68 + 6.2832 * seed);
      let v = offset + site - fract(q);
      let d = dot(v, v);
      if (d < nearest) {
        second = nearest;
        nearest = d;
        grain = hash(id + 11.2);
        normal = v;
      } else {
        second = min(second, d);
      }
    }
  }
  let seam = 1.0 - smoothstep(0.002, 0.036, second - nearest);
  let flake = 0.5 + 0.5 * cos((p.y + p.x * grain) * 400.0);
  let glint = pow(0.5 + 0.5 * cos(material.time * 1.05 - p.y * 4.0 + grain * 6.0), 4.0);
  return dye(0.04 + 0.38 * grain + 0.18 * dot(normal, vec2f(light, 0.8))
    + 0.25 * glint + seam * (0.22 + 0.22 * glint) + 0.06 * flake);
}

fn nacre(p: vec2f, light: f32) -> vec3f {
  let t = material.time;
  let swell = vec2f(0.12 * cos(t * 0.48), 0.17 * sin(t * 0.52 + p.x * 4.0));
  let fold = p.y * 1.6 + p.x * 0.7 + noise(p * 2.9 + 15.0 + swell) * 1.5;
  let layer = 0.5 + 0.5 * cos(fold * 15.0 + light + t * 0.65);
  let ridges = pow(0.5 + 0.5 * cos(fold * 83.0), 4.0);
  let luster = 0.5 + 0.5 * sin(fold * 8.0 - t * 0.79 + 1.5 * light);
  let pearl = mix(material.highlight, vec3f(0.62, 0.89, 0.84), 0.82 * luster);
  return mix(material.base, pearl, 0.10 + 0.66 * layer + 0.15 * ridges);
}

fn endGrain(p: vec2f) -> vec3f {
  let center = (p - vec2f(-0.18, 0.74)) * vec2f(1.0, 1.35);
  let cut = length(center) + 0.042 * noise(p * 7.0) + 0.016 * noise(p * 18.0);
  // Growth ripples run out from the knot, with the pores fixed in the cut.
  let growth = cut * 23.0 - material.time * 0.34 + 0.17 * sin(cut * 18.0 - material.time);
  let latewood = pow(0.5 + 0.5 * cos(growth * 6.2832), 4.0);
  let pores = noise(p * vec2f(130.0, 28.0));
  return dye(0.55 - latewood * 0.55 + pores * 0.22) * (0.82 + 0.18 * pores);
}

@fragment
fn fragment(in: Vertex) -> @location(0) vec4f {
  // A drag bends the interior of the surface while its four edges stay pinned.
  let weight = in.uv * (1.0 - in.uv);
  let bend = vec2f(material.tilt.x, -material.tilt.y) * (weight.x * weight.y);
  let p = in.uv * vec2f(material.aspect, 1.0) + bend;
  let light = 0.34 * sin(material.time * 0.38 + material.pattern) + dot(material.tilt, vec2f(0.64, -0.36));
  var color: vec3f;
  switch u32(material.pattern) {
    case 0u: { color = agate(p); }
    case 1u: { color = glass(p, light); }
    case 2u: { color = twill(p); }
    case 3u: { color = engraving(p, light); }
    case 4u: { color = mineral(p, light); }
    case 5u: { color = nacre(p, light); }
    default: { color = endGrain(p); }
  }
  let tooth = hash(floor(in.position.xy)) - 0.5;
  let grazing = 0.97 + 0.055 * cos(p.x * 3.3 - p.y * 2.1 + light);
  return vec4f(color * grazing + tooth * 0.036, 1.0);
}
