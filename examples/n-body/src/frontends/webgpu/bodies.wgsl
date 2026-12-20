@group(0) @binding(0) var<uniform> worldToClip: vec2f;
override radiusScale: f32;
override speedScale: f32;
override repulsorStart: u32;

struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) color: vec3f,
}

@vertex
fn vertex(
  @builtin(vertex_index) i: u32,
  @builtin(instance_index) instance: u32,
  @location(0) center: vec2f,
  @location(1) velocity: vec2f,
  @location(2) radius: f32,
) -> Vertex {
  // Each triangle joins the center to two neighboring corners of a 12-sided circle.
  var p = center;
  if (i % 3u != 0u) {
    let corner = i / 3u + i % 3u - 1u;
    let angle = f32(corner) * (6.28318530718 / 12.0);
    p += vec2f(cos(angle), sin(angle)) * radius * radiusScale;
  }
  var color = vec3f(1.0, 0.0, 0.0);
  if (instance < repulsorStart) {
    let intensity = min(length(velocity) * speedScale, 1.0);
    color = floor(vec3f(
      max(0.0, intensity - 0.2) / 0.8 * 255.0,
      max(0.0, intensity - 0.7) / 0.3 * 255.0,
      intensity * 155.0 + 100.0
    )) / 255.0;
  }
  return Vertex(vec4f(p * worldToClip, 0.0, 1.0), color);
}

@fragment
fn fragment(in: Vertex) -> @location(0) vec4f {
  return vec4f(in.color, 1.0);
}
