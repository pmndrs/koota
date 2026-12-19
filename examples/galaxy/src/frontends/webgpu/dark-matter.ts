/** Blend across three doublings of the visible span at the focal plane, in kpc. */
export function haloBlend(span: number) {
  return Math.max(0, Math.min(1, Math.log2(span / 48) / 3));
}

export const countGridSize = 48;

// The same displayed particles feed the dots and the projected mass map. A coarse
// count estimates the local spacing. This lets each kernel widen in sparse regions
// without assuming a halo center or fitting a radial profile.
export const darkMatterCode = /* wgsl */ `
  @group(1) @binding(1) var<storage, read> positions: array<f32>;
  @group(1) @binding(8) var<storage, read> masses: array<f32>;
  @group(2) @binding(0) var counts: texture_2d<f32>;
  @group(2) @binding(1) var linear: sampler;

  struct Splat {
    @builtin(position) position: vec4f,
    @location(0) corner: vec2f,
    @location(1) @interpolate(flat) weight: f32,
  };

  fn project(i: u32) -> vec4f {
    let at = 3u * i;
    let p = vec3f(positions[at], positions[at + 1u], positions[at + 2u]);
    return frame.projection * (frame.view * vec4f(p, 1.0));
  }

  @vertex fn dotVertex(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Splat {
    let clip = project(i);
    let corner = cornerOf(v);
    let size = 4.8 * frame.pixel;
    let offset = corner * size / frame.viewport * clip.w;
    let apparent = 0.2 * frame.scale / (max(clip.w, 0.0001) * frame.pixel);
    let fade = 1.0 - smoothstep(0.32, 1.0, frame.haloBlend);
    let weight = fade * min(1.27, 0.35 + 0.67 * apparent);
    return Splat(vec4f(clip.xy + offset, clip.zw), corner, weight);
  }

  @fragment fn dotFragment(in: Splat) -> Light {
    let peak = vec3f(0.016, 0.033, 0.095) * in.weight;
    return split(peak * exp2(-6.5 * dot(in.corner, in.corner)), 0.0, 1.0 / in.position.w);
  }

  // Share each count between the four nearest cells as the camera moves.
  @vertex fn countVertex(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Splat {
    let clip = project(i);
    let corner = cornerOf(v);
    let offset = corner * (2.0 / ${countGridSize}.0) * clip.w;
    return Splat(vec4f(clip.xy + offset, clip.zw), corner, 1.0);
  }

  @fragment fn countFragment(in: Splat) -> @location(0) f32 {
    let w = max(vec2f(0.0), 1.0 - abs(in.corner));
    return w.x * w.y;
  }

  @vertex fn densityVertex(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Splat {
    let clip = project(i);
    let uv = 0.5 + vec2f(0.5, -0.5) * clip.xy / max(clip.w, 0.0001);
    let count = textureSampleLevel(counts, linear, uv, 0.0).r;
    let cell = frame.viewport / vec2f(textureDimensions(counts));
    let span = min(frame.viewport.x, frame.viewport.y);
    let area = cell.x * cell.y / max(count, 0.25);
    let radius = clamp(sqrt(20.0 * area), 10.0 * frame.pixel, 0.085 * span);
    let corner = cornerOf(v);
    let offset = corner * (2.0 * radius) / frame.viewport * clip.w;
    // The integral of (1 - r²)³ over a disk of radius R is πR²/4. Normalize
    // each contribution so smoothing preserves projected mass at any zoom.
    let r = radius / span;
    let peak = (masses[i] / 1e10) * 4.0 / (3.14159265 * r * r);
    return Splat(vec4f(clip.xy + offset, clip.zw), corner, peak);
  }

  @fragment fn densityFragment(in: Splat) -> @location(0) f32 {
    let w = max(0.0, 1.0 - dot(in.corner, in.corner));
    return in.weight * w * w * w;
  }
`;

export const densityColorCode = /* wgsl */ `
  @group(1) @binding(9) var darkMatter: texture_2d<f32>;

  // Compress the bright center to keep the outskirts visible. Hold the
  // contrast steady once the halo fits in the shorter side of the view.
  fn showDensity(sky: vec3f, pixel: vec2f) -> vec3f {
    if (frame.haloBlend <= 0.0) { return sky; }
    let column = textureSampleLevel(darkMatter, linear, pixel / frame.viewport, 0.0).r;
    let span = min(frame.viewport.x, frame.viewport.y) * frame.distance / frame.scale;
    let gain = min(1.0, 490.0 / span);
    let x = min(1.9, asinh(0.5 * column * gain * gain) / 6.0);
    let blue = mix(vec3f(0.27, 0.22, 0.84), vec3f(0.23, 0.57, 1.0), smoothstep(0.05, 1.16, x));
    let color = mix(blue, vec3f(0.36, 0.85, 1.0), smoothstep(1.0, 1.7, x));
    let strength = 0.54 * x * x / (1.0 + 0.26 * x * x * x);
    let fade = smoothstep(0.0, 0.85, frame.haloBlend);
    return sky + (1.0 - sky) * color * strength * fade;
  }
`;
