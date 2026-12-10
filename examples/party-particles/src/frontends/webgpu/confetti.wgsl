// Orthographic world units and CSS pixels, respectively, scaled to clip space.
struct View {
  worldToClip: vec2f,
  pixelToClip: vec2f,
}
@group(0) @binding(0) var<uniform> view: View;

struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) color: vec3f,
}

@vertex
fn vertex(@builtin(vertex_index) i: u32, @location(0) positionSize: vec4f, @location(1) color: vec4f) -> Vertex {
  // Four corners in triangle-strip order, centered on the particle.
  let corner = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0 - 1.0;
  let p = positionSize.xyz;
  let spin = p.z + 0.025 * p.x + 0.035 * p.y;
  let face = abs(cos(spin + p.z));
  let axis = vec2f(cos(spin), -sin(spin));
  let normal = vec2f(-axis.y, axis.x);
  let offset = 0.42 * corner.x * axis + mix(0.08, 0.26, face) * corner.y * normal;
  let distance = 100.0 - p.z;
  let pixels = positionSize.w * (250.0 / distance);
  let center = p.xy * view.worldToClip;
  return Vertex(vec4f(center + offset * pixels * view.pixelToClip, distance / 500.0, 1.0),
                color.rgb * mix(0.62, 1.0, face));
}

@fragment
fn fragment(in: Vertex) -> @location(0) vec4f {
  return vec4f(in.color, 1.0);
}
