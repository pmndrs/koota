/**
 * Starting and finishing a tween should leave the permanent data of an element in
 * place and keep drawing all the elements fast.
 *
 * Dimensions: heavy and hot data, uniform and dynamic traits, no links, headless.
 * Axes tested: none of the profile. The pinned controls check the storage Koota picks for the
 * tweens.
 *
 * Every element holds six data traits for life and is drawn every frame. An interaction starts a
 * tween on an element: a slide, a fade, a grow or a spin. Each is a data trait that holds its
 * step and the frames it has left. A tween runs for eight frames and is then removed. At the app
 * size there are 512 elements. A frame starts 8 tweens of each kind, advances the 64 of each
 * kind that are running, removes the 8 of each that finish and draws every element.
 *
 * The kinds are independent, so an element passes through any of sixteen sets of traits. This is
 * the shape that favours storing data by entity id: the data is short lived, few entities hold
 * it at a time and the entities that do carry eleven other values.
 *
 * The first group is the scenario. Koota sees the tweens come and go and stores them by entity id.
 * The elements then share one archetype, a start or a finish moves nothing and a walk over a tween
 * and the trait it drives finds the tween by entity.
 *
 * The other groups are controls for that choice and pin the tweens. In tables, every start and
 * every finish moves a row of eleven values and the draw goes through sixteen archetypes. The
 * scenario should stay level with the faster pin. The benches split the frame into its tweens and
 * its draw.
 */
import { assert, bench } from '@pmndrs/labs';
import { createWorld, R, Self, trait, type Entity } from 'koota';
import { group } from '../../group';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';

// Every count below is a share of the bench size.
const MASK = COUNT - 1;
// The frames a tween runs for.
const LIFE = 8;
// Odd strides visit every element, each kind in an order of its own, so the kinds combine freely.
const STRIDES = [1171, 1877, 2583, 3289];

type Vector = { x: number; y: number };
type Extent = { w: number; h: number };

function createTweens(pinned?: 'table' | 'sparse') {
  const Position = trait({ x: 0, y: 0 });
  const Size = trait({ w: 8, h: 4 });
  const Opacity = trait({ value: 1 });
  const Rotation = trait({ angle: 0 });
  const Color = trait({ r: 1, g: 1, b: 1 });
  const Depth = trait({ z: 0 });

  const tween = <T extends { setStorage(storage: 'table' | 'sparse'): T }>(kind: T) =>
    pinned ? kind.setStorage(pinned) : kind;
  const Slide = tween(trait({ dx: 0, dy: 0, left: 0 }));
  const Fade = tween(trait({ step: 0, left: 0 }));
  const Grow = tween(trait({ dw: 0, dh: 0, left: 0 }));
  const Spin = tween(trait({ step: 0, left: 0 }));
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

  // Each kind drives one trait of its element and removes itself when it runs out.
  function slide(position: Vector, tween: { dx: number; dy: number; left: number }, entity: Entity) {
    position.x += tween.dx;
    position.y += tween.dy;
    if (--tween.left === 0) entity.remove(Slide);
  }
  function fade(opacity: { value: number }, tween: { step: number; left: number }, entity: Entity) {
    opacity.value += tween.step;
    if (--tween.left === 0) entity.remove(Fade);
  }
  function grow(size: Extent, tween: { dw: number; dh: number; left: number }, entity: Entity) {
    size.w += tween.dw;
    size.h += tween.dh;
    if (--tween.left === 0) entity.remove(Grow);
  }
  function spin(rotation: { angle: number }, tween: { step: number; left: number }, entity: Entity) {
    rotation.angle += tween.step;
    if (--tween.left === 0) entity.remove(Spin);
  }
  const advance = () => {
    world.query(Position, Slide, Self).each(slide);
    world.query(Opacity, Fade, Self).each(fade);
    world.query(Size, Grow, Self).each(grow);
    world.query(Rotation, Spin, Self).each(spin);
  };

  // Every element goes to a buffer, as it would on its way to a renderer.
  const drawn = new Float64Array(COUNT * 5);
  let drawnCount = 0;
  function draw(
    position: Readonly<Vector>,
    size: Readonly<Extent>,
    opacity: { readonly value: number }
  ) {
    drawn[drawnCount++] = position.x;
    drawn[drawnCount++] = position.y;
    drawn[drawnCount++] = size.w;
    drawn[drawnCount++] = size.h;
    drawn[drawnCount++] = opacity.value;
  }
  const drawAll = () => {
    drawnCount = 0;
    world.query(R(Position, Size, Opacity)).each(draw);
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

  return { world, frame, tweens, drawAll, check };
}

for (const [title, pinned] of [
  [`tweens ${COUNT} @tweens @dynamic`, undefined],
  [`tweens ${COUNT}, tweens pinned to tables @tweens @control @pinned`, 'table'],
  [`tweens ${COUNT}, tweens pinned to entity ids @tweens @control @pinned`, 'sparse'],
] as const) {
  group(title, () => {
    for (const [name, part] of [
      ['frame', 'frame'],
      ['start and advance tweens', 'tweens'],
      ['draw all', 'drawAll'],
    ] as const) {
      bench(name, function* () {
        warmWalks();
        warmTraits();
        const scene = createTweens(pinned);
        // Enough frames for every element to have run each kind of tween at least once.
        for (let i = 0; i < 96; i++) scene.frame();

        yield { bench: scene[part], snapshot: scene.check };
        scene.world.destroy();
      });
    }
  });
}
