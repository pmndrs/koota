/**
 * Hot and steady, on an entity's own traits: many mutations and no structural changes.
 *
 * Every entity swings on a spring and is drawn. A frame pulls each velocity toward the origin,
 * moves each position by it and copies the position to a transform, which is an object as the mesh
 * of a renderer is. At the app size there are 512
 * entities and every one of them is written three times.
 *
 * The groups differ only in fragmentation. Entities share one set of traits or are spread over
 * 12, and no walk asks about the traits that set them apart.
 *
 * The same workload is written for Flecs and Bevy in benches/native. All of them must reach the
 * same checksum, so a change to the work here has to be made there too.
 */
import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, R } from 'koota';
import { kindTraits } from '../../kinds';
import { COUNT } from '../../size';
import { warmWalks } from '../../warm-walks';
import { Position, Transform, Velocity } from './traits';

type Vec2 = { x: number; y: number };

function createMovement(kinds: 1 | 12) {
  const world = createWorld();
  const entities = Array.from({ length: COUNT }, (_, i) =>
    world.spawn(
      Position({ x: i + 0.5, y: 0.25 }),
      Velocity({ x: 0.5, y: 0.5 }),
      Transform,
      ...kindTraits(i, kinds)
    )
  );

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
    world.query(R(Position), Transform).each((position: Readonly<Vec2>, transform) => {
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

for (const kinds of [1, 12] as const) {
  const title = `movement ${COUNT}, ${kinds === 1 ? 'one kind' : '12 kinds'}`;
  group(`${title} @move-and-sync @hot @steady`, () => {
    for (const part of ['frame', 'accelerate', 'move', 'sync'] as const) {
      bench(part, function* () {
        warmWalks();
        const movement = createMovement(kinds);
        for (let i = 0; i < 96; i++) movement.frame();
        // The checksum that benches/native reaches after the same 96 frames
        assert.equal(movement.checksum(), COUNT === 512 ? 414293.99783409096 : 435760068.8694624);
        yield { bench: movement[part], snapshot: movement.check };
        movement.world.destroy();
      });
    }
  });
}
