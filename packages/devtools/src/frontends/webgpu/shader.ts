/**
 * Draws the dots behind the graph, the links as curves, and everything else as boxes and letters.
 * The nodes slide and fade here, by the time of the frame, so nothing but that time is sent while
 * they do.
 */
export const shader = /* wgsl */ `
struct Frame {
  // Where the graph is in its room, in pixels of the panel, and how large.
  view: vec2f,
  scale: f32,
  // Device pixels in a pixel of the panel.
  density: f32,
  room: vec2f,
  time: f32,
  slideTime: f32,
  leadsDown: f32,
  // Pixels of the atlas in a pixel of the graph.
  texels: f32,
  dotColor: u32,
}

struct Link {
  ends: vec2u,
  // From the middle of each node to where the link meets it, or to the middle of its circle when the
  // graph leads down.
  start: vec2f,
  end: vec2f,
  // Of the circles, and how far what is written below them reaches under each.
  radii: vec2f,
  feet: vec2f,
  bend: f32,
  color: u32,
  width: f32,
  isDashed: u32,
}

struct Quad {
  // The node that it is on, or the link when it is along one.
  anchor: u32,
  along: f32,
  corner: vec2f,
  size: vec2f,
  // Where its letter is in the atlas.
  letter: vec2f,
  fill: u32,
  stroke: u32,
  strokeWidth: f32,
  radius: f32,
  // Which corners are round, from the top left one on in the direction of a clock.
  round: u32,
  kind: u32,
}
const LETTER = 1u;
const DASHED = 2u;

@group(0) @binding(0) var<uniform> frame: Frame;
// Where each node slides from and to.
@group(0) @binding(1) var<storage, read> slides: array<vec4f>;
// When it started to slide, and what it fades from and to since when.
@group(0) @binding(2) var<storage, read> nodeTimes: array<vec4f>;
@group(0) @binding(3) var<storage, read> links: array<Link>;
@group(0) @binding(4) var<storage, read> linkTimes: array<vec4f>;
@group(0) @binding(5) var<storage, read> quads: array<Quad>;
@group(0) @binding(6) var atlas: texture_2d<f32>;
@group(0) @binding(7) var atlasSampler: sampler;

fn placeOf(node: u32) -> vec2f {
  let slide = slides[node];
  let left = 1 - saturate((frame.time - nodeTimes[node].x) / frame.slideTime);
  return mix(slide.xy, slide.zw, 1 - left * left * left);
}

fn opacityOf(times: vec4f) -> f32 {
  return mix(times.y, times.z, saturate((frame.time - times.w) / 150));
}

// To the space of the screen, from pixels of the graph.
fn project(point: vec2f) -> vec4f {
  let part = (point * frame.scale + frame.view) / frame.room;
  return vec4f(part.x * 2 - 1, 1 - part.y * 2, 0, 1);
}

// Over all of the room.
@vertex
fn dotVertex(@builtin(vertex_index) corner: u32) -> @builtin(position) vec4f {
  return vec4f(f32(corner % 2) * 2 - 1, f32(corner / 2) * 2 - 1, 0, 1);
}

// How much of a pixel the dots cover that are this far apart, as seen from one of them.
fn coverOf(at: vec2f, gap: f32, radius: f32) -> f32 {
  let toDot = at - round(at / gap) * gap;
  return saturate((radius - length(toDot)) * frame.density + 0.5);
}

// Every fourth dot is one of a higher order, which is larger. Zoomed in four times, each dot has
// grown to the next order and new ones have come up between them, so it looks the same again.
@fragment
fn dotFragment(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let at = position.xy / frame.density - frame.view;
  let grown = fract(log2(frame.scale) / 2);
  let gap = 14 * pow(4, grown);
  let cover = max(
    coverOf(at, gap / 4, 1) * smoothstep(0.4, 1, grown),
    max(coverOf(at, gap, mix(1, 1.6, grown)), coverOf(at, gap * 4, 1.6)),
  );
  let color = unpack4x8unorm(frame.dotColor);
  let alpha = color.a * cover;
  return vec4f(color.rgb * alpha, alpha);
}

struct Way { a: vec2f, b: vec2f, c: vec2f, d: vec2f }

fn trace(link: Link) -> Way {
  let start = placeOf(link.ends.x) + link.start;
  let end = placeOf(link.ends.y) + link.end;
  if (frame.leadsDown == 0) {
    let a = start;
    let d = end;
    // Around the right of both when they are on the same side, or else in between.
    let middle = select((a.x + d.x) / 2, max(a.x, d.x) + link.bend, link.bend > 0);
    return Way(a, vec2f(middle, a.y), vec2f(middle, d.y), d);
  }
  if (link.ends.x == link.ends.y) {
    let a = start + vec2f(link.radii.x, -link.radii.x / 2);
    let d = start + vec2f(link.radii.x, link.radii.x / 2);
    let reach = 22 + abs(link.bend) * 2;
    return Way(a, a + vec2f(reach, -8), d + vec2f(reach, 8), d);
  }
  let way = (end - start) / max(distance(start, end), 0.001);
  let aside = vec2f(link.bend * 0.4, 0);
  var a = start + way * link.radii.x;
  var d = end - way * link.radii.y;
  // Below a circle it keeps clear of what is written there.
  let bottoms = vec2f(start.y, end.y) + link.radii + link.feet;
  if (d.y > bottoms.x) { a = vec2f(start.x, bottoms.x); }
  else if (a.y > bottoms.y) { d = vec2f(end.x, bottoms.y); }
  a += aside;
  d += aside;
  let reach = max(abs(d.y - a.y) / 2, 16) * select(1., -1., d.y < a.y);
  return Way(a, a + vec2f(link.bend, reach), d + vec2f(link.bend, -reach), d);
}

fn pointOn(way: Way, t: f32) -> vec2f {
  let u = 1 - t;
  return u * u * u * way.a + 3 * u * u * t * way.b + 3 * u * t * t * way.c + t * t * t * way.d;
}

fn directionOn(way: Way, t: f32) -> vec2f {
  let u = 1 - t;
  let to = u * u * (way.b - way.a) + 2 * u * t * (way.c - way.b) + t * t * (way.d - way.c);
  return to / max(length(to), 0.001);
}

struct LinkPoint {
  @builtin(position) position: vec4f,
  @location(0) color: vec4f,
  // Across the link from its middle, along it from its start, and what is left of it.
  @location(1) across: f32,
  @location(2) along: f32,
  @location(3) left: f32,
  @location(4) @interpolate(flat) width: f32,
  @location(5) @interpolate(flat) isDashed: u32,
}

@vertex
fn linkVertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) index: u32) -> LinkPoint {
  let link = links[index];
  let way = trace(link);
  let t = f32(corner / 2) / 24;
  let point = pointOn(way, t);
  let to = directionOn(way, t);
  var out: LinkPoint;
  // As wide as the head of the arrow, with a pixel around it for a smooth edge.
  out.across = (f32(corner % 2) * 2 - 1) * (4 + 1 / (frame.scale * frame.density));
  out.position = project(point + vec2f(-to.y, to.x) * out.across);
  out.along = t * distance(way.a, way.d);
  out.left = distance(point, way.d);
  out.color = unpack4x8unorm(link.color) * vec4f(1, 1, 1, opacityOf(linkTimes[index]));
  out.width = link.width;
  out.isDashed = link.isDashed;
  return out;
}

@fragment
fn linkFragment(in: LinkPoint) -> @location(0) vec4f {
  let line = in.width / 2 - abs(in.across);
  var inside = line;
  if (frame.leadsDown == 1) {
    let head = min(in.left / 2 - abs(in.across), 7.2 - in.left);
    inside = max(head, min(line, in.left - 4));
    if (in.isDashed == 1 && head < 0 && fract(in.along / 6) > 0.5) { discard; }
  }
  let alpha = in.color.a * saturate(inside * frame.scale * frame.density + 0.5);
  return vec4f(in.color.rgb * alpha, alpha);
}

struct QuadPoint {
  @builtin(position) position: vec4f,
  // From the middle of the box, or in the atlas for a letter.
  @location(0) at: vec2f,
  @location(1) @interpolate(flat) index: u32,
  @location(2) @interpolate(flat) opacity: f32,
}

@vertex
fn quadVertex(@builtin(vertex_index) corner: u32, @builtin(instance_index) index: u32) -> QuadPoint {
  let quad = quads[index];
  let side = vec2f(f32(corner % 2), f32(corner / 2));
  var out: QuadPoint;
  out.index = index;
  var anchor: vec2f;
  if (quad.along < 0) {
    anchor = placeOf(quad.anchor);
    out.opacity = opacityOf(nodeTimes[quad.anchor]);
  } else {
    anchor = pointOn(trace(links[quad.anchor]), quad.along);
    out.opacity = opacityOf(linkTimes[quad.anchor]);
  }
  if (quad.kind == LETTER) {
    out.at = quad.letter + side * quad.size * frame.texels;
    out.position = project(anchor + quad.corner + side * quad.size);
    return out;
  }
  // Room for the outer half of the line around it and for a smooth edge.
  let more = quad.strokeWidth / 2 + 1 / (frame.scale * frame.density);
  out.at = (side - 0.5) * (quad.size + 2 * more);
  out.position = project(anchor + quad.corner + quad.size / 2 + out.at);
  return out;
}

@fragment
fn quadFragment(in: QuadPoint) -> @location(0) vec4f {
  let quad = quads[in.index];
  let fill = unpack4x8unorm(quad.fill) * vec4f(1, 1, 1, in.opacity);
  if (quad.kind == LETTER) {
    let alpha = fill.a * textureSampleLevel(atlas, atlasSampler, in.at / vec2f(textureDimensions(atlas)), 0).r;
    return vec4f(fill.rgb * alpha, alpha);
  }

  let corner = select(select(0u, 1u, in.at.x > 0), select(3u, 2u, in.at.x > 0), in.at.y > 0);
  let radius = select(0., quad.radius, ((quad.round >> corner) & 1) == 1);
  let past = abs(in.at) - quad.size / 2 + radius;
  let outside = length(max(past, vec2f())) + min(max(past.x, past.y), 0) - radius;
  let pixels = frame.scale * frame.density;

  let filled = fill.a * saturate(0.5 - outside * pixels);
  let stroke = unpack4x8unorm(quad.stroke) * vec4f(1, 1, 1, in.opacity);
  var lined = stroke.a * saturate((quad.strokeWidth / 2 - abs(outside)) * pixels + 0.5);
  if (quad.strokeWidth == 0) { lined = 0; }
  if (quad.kind == DASHED && fract(atan2(in.at.y, in.at.x) * radius / 6) > 0.5) { lined = 0; }
  return vec4f(fill.rgb * filled * (1 - lined) + stroke.rgb * lined, filled * (1 - lined) + lined);
}
`;
