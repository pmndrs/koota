/**
 * The frame of scenarios/tweens as the comparison runs it. Queries are kept outside the frame and
 * the draw reads the columns, as the systems of the other engines do.
 */
import { assert } from '@pmndrs/labs';
import { createWorld, R, Self, trait, type Entity } from 'koota';
import { COUNT } from '../../../size';

// Every count below is a share of the bench size.
const MASK = COUNT - 1;
// The frames a tween runs for.
const LIFE = 8;
// Odd strides visit every element, each kind in an order of its own, so the kinds combine freely.
const STRIDES = [1171, 1877, 2583, 3289];

type Vector = { x: number; y: number };
type Extent = { w: number; h: number };

export function createScenario(storage?: 'table' | 'sparse') {
  const Position = trait({ x: 0, y: 0 });
  const Size = trait({ w: 8, h: 4 });
  const Opacity = trait({ value: 1 });
  const Rotation = trait({ angle: 0 });
  const Color = trait({ r: 1, g: 1, b: 1 });
  const Depth = trait({ z: 0 });

  const stored = <T extends { setStorage(storage: 'table' | 'sparse'): T }>(tween: T) =>
    storage ? tween.setStorage(storage) : tween;
  const Slide = stored(trait({ dx: 0, dy: 0, left: 0 }));
  const Fade = stored(trait({ step: 0, left: 0 }));
  const Grow = stored(trait({ dw: 0, dh: 0, left: 0 }));
  const Spin = stored(trait({ step: 0, left: 0 }));
  const kinds = [Slide, Fade, Grow, Spin];

  const world = createWorld();
  const elements: Entity[] = [];
  for (let i = 0; i < COUNT; i++) {
    elements.push(
      world.spawn(Position({ x: i + 0.5, y: 0.25 }), Size, Opacity, Rotation, Color, Depth)
    );
  }

  // The steps each tween of an element will have taken once it has run out, by kind. A check
  // takes off the steps a running tween still has left.
  const committed = new Float64Array(4 * COUNT);

  let frames = 0;
  // Sixty-four frames of eight starts reach every element once. A tween is long gone by the time
  // its element is reached again.
  const start = () => {
    const first = (frames & 63) * (COUNT / 64);
    frames++;
    for (let i = 0; i < COUNT / 64; i++) {
      const slot = first + i;
      // Steps are halves, quarters and eighths, which add without rounding in any walk order.
      elements[(slot * STRIDES[0]) & MASK].add(Slide({ dx: 0.5, dy: 0.25, left: LIFE }));
      elements[(slot * STRIDES[1]) & MASK].add(Fade({ step: 0.125, left: LIFE }));
      elements[(slot * STRIDES[2]) & MASK].add(Grow({ dw: 0.25, dh: 0.5, left: LIFE }));
      elements[(slot * STRIDES[3]) & MASK].add(Spin({ step: 0.5, left: LIFE }));
      for (let k = 0; k < 4; k++) committed[k * COUNT + ((slot * STRIDES[k]) & MASK)] += LIFE;
    }
  };

  // Each kind drives one trait of its element. The tweens that run out are removed after the walk,
  // so the walk has no structural changes to hold back.
  const finished: Entity[] = [];
  const end = (kind: (typeof kinds)[number]) => {
    for (const entity of finished) entity.remove(kind);
    finished.length = 0;
  };
  function slide(position: Vector, tween: { dx: number; dy: number; left: number }, entity: Entity) {
    position.x += tween.dx;
    position.y += tween.dy;
    if (--tween.left === 0) finished.push(entity);
  }
  function fade(opacity: { value: number }, tween: { step: number; left: number }, entity: Entity) {
    opacity.value += tween.step;
    if (--tween.left === 0) finished.push(entity);
  }
  function grow(size: Extent, tween: { dw: number; dh: number; left: number }, entity: Entity) {
    size.w += tween.dw;
    size.h += tween.dh;
    if (--tween.left === 0) finished.push(entity);
  }
  function spin(rotation: { angle: number }, tween: { step: number; left: number }, entity: Entity) {
    rotation.angle += tween.step;
    if (--tween.left === 0) finished.push(entity);
  }
  const sliding = world.query(Position, Slide, Self);
  const fading = world.query(Opacity, Fade, Self);
  const growing = world.query(Size, Grow, Self);
  const spinning = world.query(Rotation, Spin, Self);
  const advance = () => {
    sliding.each(slide);
    end(Slide);
    fading.each(fade);
    end(Fade);
    growing.each(grow);
    end(Grow);
    spinning.each(spin);
    end(Spin);
  };

  // Every element goes to a buffer, as it would on its way to a renderer.
  const drawn = new Float64Array(COUNT * 5);
  let drawnCount = 0;
  const drawable = world.query(R(Position, Size, Opacity));
  const drawAll = () => {
    let n = 0;
    for (const { table } of drawable.tables()) {
      const [position, size, opacity] = table.columns;
      const { count } = table;
      for (let row = 0; row < count; row++) {
        drawn[n++] = position.x[row];
        drawn[n++] = position.y[row];
        drawn[n++] = size.w[row];
        drawn[n++] = size.h[row];
        drawn[n++] = opacity.value[row];
      }
    }
    drawnCount = n;
  };

  const tweens = () => {
    start();
    advance();
  };
  const frame = () => {
    tweens();
    drawAll();
  };

  /** Compares the world and one fresh draw with what the starts so far must have left. */
  const check = () => {
    drawAll();
    // The frames each element's tween still has to run, by kind. A tween started n frames ago
    // has been advanced n + 1 times.
    const left = new Uint8Array(4 * COUNT);
    for (let age = 0; age < LIFE - 1 && age < frames; age++) {
      const first = ((frames - 1 - age) & 63) * (COUNT / 64);
      for (let i = 0; i < COUNT / 64; i++) {
        for (let k = 0; k < 4; k++) {
          left[k * COUNT + (((first + i) * STRIDES[k]) & MASK)] = LIFE - 1 - age;
        }
      }
    }
    let expectedDrawn = 0;
    for (let i = 0; i < COUNT; i++) {
      const element = elements[i];
      const steps = [0, 0, 0, 0];
      for (let k = 0; k < 4; k++) {
        const remaining = left[k * COUNT + i];
        assert.equal(element.has(kinds[k]), remaining !== 0);
        if (remaining !== 0) assert.equal(element.get(kinds[k])!.left, remaining);
        steps[k] = committed[k * COUNT + i] - remaining;
      }
      const position = element.get(Position)!;
      const size = element.get(Size)!;
      assert.equal(position.x, i + 0.5 + steps[0] * 0.5);
      assert.equal(position.y, 0.25 + steps[0] * 0.25);
      assert.equal(element.get(Opacity)!.value, 1 + steps[1] * 0.125);
      assert.equal(size.w, 8 + steps[2] * 0.25);
      assert.equal(size.h, 4 + steps[2] * 0.5);
      assert.equal(element.get(Rotation)!.angle, steps[3] * 0.5);
      assert.equal(element.get(Color)!.g, 1);
      assert.equal(element.get(Depth)!.z, 0);
      expectedDrawn += position.x + position.y + size.w + size.h + element.get(Opacity)!.value;
    }
    let drawnSum = 0;
    for (let i = 0; i < drawnCount; i++) drawnSum += drawn[i];
    assert.equal(drawnCount, 5 * COUNT);
    assert.equal(drawnSum, expectedDrawn);
    for (let k = 0; k < 4; k++) {
      assert.equal(world.query(kinds[k]).length, Math.min(frames, LIFE - 1) * (COUNT / 64));
    }
    return COUNT;
  };

  const checksum = () => {
    let rotation = 0,
      left = 0,
      fixed = 0;
    for (const [i, element] of elements.entries()) {
      rotation += (i + 1) * element.get(Rotation)!.angle;
      fixed += element.get(Color)!.g + element.get(Depth)!.z;
      for (const [k, kind] of kinds.entries()) {
        if (element.has(kind)) left += (i + 1) * (k + 1) * element.get(kind)!.left;
      }
    }
    return [drawn.reduce((x, y) => x + y, 0), rotation, left, fixed];
  };

  return { frame, checksum, check, storage: () => kinds.map((t) => t.storage) };
}
