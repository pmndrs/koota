struct View {
  worldToClip: vec2f,
  time: f32,
  cameraZ: f32,
  plum: vec3f,
  violet: vec3f,
  rose: vec3f,
  lilac: vec3f,
}
@group(0) @binding(0) var<uniform> view: View;
override wingRootY: f32;

struct BackgroundVertex {
  @builtin(position) position: vec4f,
  @location(0) violetOffset: vec2f,
  @location(1) roseOffset: vec2f,
}

@vertex
fn backgroundVertex(@builtin(vertex_index) i: u32) -> BackgroundVertex {
  // One triangle covers the viewport, with UVs measured from the lower left.
  let uv = array(vec2f(0, 0), vec2f(2, 0), vec2f(0, 2))[i];
  let t = view.time * 0.12;
  let violetCenter = vec2f(0.40 + 0.29 * sin(t), 0.62 + 0.22 * cos(t * 0.8));
  let roseCenter = vec2f(0.61 + 0.27 * cos(t * 0.7), 0.40 + 0.25 * sin(t * 0.9));
  let aspect = view.worldToClip.y / view.worldToClip.x;
  let scale = vec2f(aspect, 1.0) / max(aspect, 1.0);
  return BackgroundVertex(
    vec4f(uv * 2.0 - 1.0, 1.0, 1.0),
    (uv - violetCenter) * scale,
    (uv - roseCenter) * scale
  );
}

fn field(offset: vec2f) -> f32 {
  return 1.0 - smoothstep(0.0, 1.0, dot(offset, offset));
}

@fragment
fn backgroundFragment(in: BackgroundVertex) -> @location(0) vec4f {
  let cool = field(in.violetOffset * vec2f(1.45, 2.2));
  let warm = field(in.roseOffset * vec2f(1.85, 1.6));
  var color = mix(view.plum, view.violet, cool);
  color = mix(color, view.rose, warm);
  color = mix(color, view.lilac, cool * warm);
  let dither = fract(dot(in.position.xy, vec2f(0.75487766, 0.56984029))) - 0.5;
  return vec4f(color + dither / 255.0, 1.0);
}

fn wingAngle(bird: f32) -> f32 {
  let glide = 3.0 + 2.0 * fract(bird * 0.4142);
  let beatDuration = 0.7;
  let cycle = glide + 2.0 * beatDuration;
  let t = (view.time + fract(bird * 0.618) * cycle) % cycle;
  let glideAngle = 0.18;
  if (t < glide) { return glideAngle; }

  // Lift slowly, sweep down, then ease back into the glide pose.
  let beat = fract((t - glide) / beatDuration);
  var angle = mix(glideAngle, 1.0, smoothstep(0.0, 0.5, beat));
  angle = mix(angle, -0.42, smoothstep(0.5, 0.78, beat));
  return mix(angle, glideAngle, smoothstep(0.78, 1.0, beat));
}

struct BirdVertex {
  @builtin(position) position: vec4f,
  @location(0) offset: vec3f,
  @location(1) color: vec3f,
}

@vertex
fn birdVertex(
  @builtin(instance_index) instance: u32,
  @location(0) vertex: vec3f,
  @location(1) center: vec3f,
  @location(2) velocity: vec3f,
  @location(3) color: vec3f,
) -> BirdVertex {
  var p = vertex;
  let span = abs(p.y) - wingRootY;
  if (span > 0.0) {
    let angle = wingAngle(f32(instance));
    p.y += sign(p.y) * span * (cos(angle) - 1.0);
    p.z += span * sin(angle);
  }

  // Project the flock onto XY, keeping the depth of the paper folds.
  var forward = vec2f(1.0, 0.0);
  if (any(velocity.xy != vec2f(0))) {
    forward = normalize(velocity.xy);
  }
  let side = vec2f(-forward.y, forward.x);
  let offset = vec3f(p.x * forward + p.y * side, p.z);
  let xy = (center.xy + offset.xy) * view.worldToClip * view.cameraZ;
  let distance = view.cameraZ - offset.z;
  return BirdVertex(vec4f(xy, distance - 0.1, distance), offset, color);
}

@fragment
fn birdFragment(in: BirdVertex) -> @location(0) vec4f {
  // Screen Y points down, so take the Y derivative first for a front-facing normal.
  let normal = normalize(cross(dpdy(in.offset), dpdx(in.offset)));
  let sunlight = max(0.0, dot(normal, normalize(vec3f(-2, 3, 3))));
  let light = (1.4 + 2.2 * sunlight) / 3.14159265;
  return vec4f(in.color * light, 1.0);
}
