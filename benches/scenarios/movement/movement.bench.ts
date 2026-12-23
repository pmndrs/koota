/**
 * Every entity moves every frame.
 *
 * Dimensions: light and hot data, uniform and steady traits, no links, headless.
 * Axes tested: data from cold to hot (1 in 16 moves) and traits from uniform to varied (12
 * kinds).
 *
 * Every entity swings on a spring and is drawn. A frame pulls each velocity toward the origin,
 * moves each position by it and copies the position to a transform, which is an object as the mesh
 * of a renderer is. At the app size there are 512 entities and every one of them is written three
 * times.
 *
 * Every other group changes one thing against one kind. The entities are spread over 12 sets of
 * traits that no walk asks about, which leaves the cost of fragmentation. Or only 1 in 16 holds a
 * velocity, which makes the world cold. The walks stay and the rows go, so what is left is the
 * fixed cost of a walk.
 *
 * The first two are written for Flecs and Bevy in benches/native. All of them must reach the
 * same checksum, so a change to the work here has to be made there too.
 */
import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, R } from 'koota';
import { kindTraits } from '../../kinds';
import { COUNT } from '../../size';
import { warmWalks } from '../../warm-walks';
import { Position, Transform, Velocity } from './traits';

type Vec2 = { x: number; y: number };

function createMovement(kinds: 1 | 12, step: 1 | 16) {
  const world = createWorld();
  const entities = Array.from({ length: COUNT }, (_, i) => {
    const traits = [Position({ x: i + 0.5, y: 0.25 }), Transform, ...kindTraits(i, kinds)];
    if (i % step === 0) traits.push(Velocity({ x: 0.5, y: 0.5 }));
    return world.spawn(...traits);
  });

  const accelerate = () => {
    world.query(R(Position), Velocity).each((position, velocity) => {
      velocity.x -= position.x * 0.0625;
      velocity.y -= position.y * 0.0625;
    });
  };

  const move = () => {
    world.query(Position, R(Velocity)).each((position, velocity) => {
      position.x += velocity.x;
      position.y += velocity.y;
    });
  };

  const sync = () => {
    const moving = world.query(Velocity, Position, Transform);
    moving.select(R(Position), Transform).each((position: Readonly<Vec2>, transform) => {
      transform.x = position.x * transform.scale;
      transform.y = position.y * transform.scale;
    });
  };

  const frame = () => {
    accelerate();
    move();
    sync();
  };

  /** Sums the entities in spawn order, so every engine adds the same numbers alike. */
  const checksum = () => {
    let sum = 0;
    for (const entity of entities) {
      const position = entity.get(Position)!;
      const transform = entity.get(Transform)!;
      sum += position.x + position.y * 2 + transform.x * 3 + transform.y * 4;
    }
    return sum;
  };

  const check = () => {
    assert.equal(Number.isFinite(checksum()), true);
    return COUNT;
  };

  return { world, frame, accelerate, move, sync, checksum, check };
}

for (const [title, kinds, step, tags] of [
  ['one kind', 1, 1, '@hot @steady'],
  ['12 kinds', 12, 1, '@hot @steady'],
  ['1 in 16 moves', 1, 16, '@cold @steady'],
] as const) {
  group(`movement ${COUNT}, ${title} @move-and-sync ${tags}`, () => {
    for (const part of ['frame', 'accelerate', 'move', 'sync'] as const) {
      bench(part, function* () {
        warmWalks();
        const movement = createMovement(kinds, step);
        for (let i = 0; i < 96; i++) movement.frame();
        // The checksum that benches/native reaches after the same 96 frames
        const hot = COUNT === 512 ? 414293.99783409096 : 435760068.8694624;
        const cold = COUNT === 512 ? 150153.51047169397 : 153108288.64376745;
        assert.equal(movement.checksum(), step === 1 ? hot : cold);
        yield { bench: movement[part], snapshot: movement.check };
        movement.world.destroy();
      });
    }
  });
}
