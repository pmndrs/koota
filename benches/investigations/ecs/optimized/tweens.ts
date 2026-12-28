import { createWorld, R, Self, system, type Entity } from 'koota';
import {
  Color,
  Depth,
  Fade,
  Grow,
  Opacity,
  Position,
  Rotation,
  Size,
  Slide,
  Spin,
  tweens,
} from '../../../scenarios/tweens/traits';
import { COUNT } from '../../../size';

/**
 * The frame of scenarios/tweens in systems, where the Vite plugin compiles each walk. The other
 * frame keeps its queries outside the frame, which is the fastest way without the plugin.
 */
const MASK = COUNT - 1;
const LIFE = 8;
const STRIDES = [1171, 1877, 2583, 3289];

const start = system((_world, elements: Entity[], first: number) => {
  for (let slot = first; slot < first + COUNT / 64; slot++) {
    elements[(slot * STRIDES[0]) & MASK].add(Slide({ dx: 0.5, dy: 0.25, left: LIFE }));
    elements[(slot * STRIDES[1]) & MASK].add(Fade({ step: 0.125, left: LIFE }));
    elements[(slot * STRIDES[2]) & MASK].add(Grow({ dw: 0.25, dh: 0.5, left: LIFE }));
    elements[(slot * STRIDES[3]) & MASK].add(Spin({ step: 0.5, left: LIFE }));
  }
});

const advance = system((world, finished: Entity[]) => {
  world.query(Position, Slide, Self).each((position, tween, entity) => {
    position.x += tween.dx;
    position.y += tween.dy;
    if (--tween.left === 0) finished.push(entity);
  });
  for (const entity of finished) entity.remove(Slide);
  finished.length = 0;
  world.query(Opacity, Fade, Self).each((opacity, tween, entity) => {
    opacity.value += tween.step;
    if (--tween.left === 0) finished.push(entity);
  });
  for (const entity of finished) entity.remove(Fade);
  finished.length = 0;
  world.query(Size, Grow, Self).each((size, tween, entity) => {
    size.w += tween.dw;
    size.h += tween.dh;
    if (--tween.left === 0) finished.push(entity);
  });
  for (const entity of finished) entity.remove(Grow);
  finished.length = 0;
  world.query(Rotation, Spin, Self).each((rotation, tween, entity) => {
    rotation.angle += tween.step;
    if (--tween.left === 0) finished.push(entity);
  });
  for (const entity of finished) entity.remove(Spin);
  finished.length = 0;
});

const draw = system((world, drawn: Float64Array) => {
  let n = 0;
  world.query(R(Position, Size, Opacity)).each((position, size, opacity) => {
    drawn[n++] = position.x;
    drawn[n++] = position.y;
    drawn[n++] = size.w;
    drawn[n++] = size.h;
    drawn[n++] = opacity.value;
  });
});

export function createScenario() {
  const world = createWorld();
  const elements = Array.from({ length: COUNT }, (_, i) =>
    world.spawn(Position({ x: i + 0.5, y: 0.25 }), Size, Opacity, Rotation, Color, Depth)
  );
  // The other frame keeps the steps each tween will have taken for its check.
  const committed = new Float64Array(4 * COUNT);
  const drawn = new Float64Array(COUNT * 5);
  const finished: Entity[] = [];
  let frames = 0;
  const frame = () => {
    const first = (frames & 63) * (COUNT / 64);
    frames++;
    start(world, elements, first);
    for (let slot = first; slot < first + COUNT / 64; slot++) {
      for (let k = 0; k < 4; k++) committed[k * COUNT + ((slot * STRIDES[k]) & MASK)] += LIFE;
    }
    advance(world, finished);
    draw(world, drawn);
  };

  const checksum = () => {
    let rotation = 0,
      left = 0,
      fixed = 0;
    for (const [i, element] of elements.entries()) {
      rotation += (i + 1) * element.get(Rotation)!.angle;
      fixed += element.get(Color)!.g + element.get(Depth)!.z;
      for (const [k, kind] of tweens.entries()) {
        if (element.has(kind)) left += (i + 1) * (k + 1) * element.get(kind)!.left;
      }
    }
    return [drawn.reduce((x, y) => x + y, 0), rotation, left, fixed];
  };

  return { frame, checksum, check: () => {}, storage: () => tweens.map((t) => t.storage) };
}
