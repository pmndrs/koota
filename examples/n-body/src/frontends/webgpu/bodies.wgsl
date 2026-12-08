@group(0) @binding(0) var<uniform> worldToClip: vec2f;
override radius: f32;

struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) color: vec3f,
}

@vertex
fn vertex(
  @builtin(vertex_index) i: u32,
  @location(0) scale: f32,
  @location(1) center: vec2f,
  @location(2) color: vec3f,
) -> Vertex {
  // Each triangle joins the center to two neighboring corners of a 12-sided circle.
  var p = center;
  if (i % 3u != 0u) {
    let corner = i / 3u + i % 3u - 1u;
    let angle = f32(corner) * (6.28318530718 / 12.0);
    p += vec2f(cos(angle), sin(angle)) * radius * scale;
  }
  return Vertex(vec4f(p * worldToClip, 0.0, 1.0), color);
}

@fragment
fn fragment(in: Vertex) -> @location(0) vec4f {
  return vec4f(in.color, 1.0);
}
