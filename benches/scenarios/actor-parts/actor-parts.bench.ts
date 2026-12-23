/**
 * Parts that follow the actor they belong to.
 *
 * Dimensions: light and hot data, uniform and steady traits, one parent that is fixed, headless.
 * Axes tested: links from none to one parent (the field control) and traits from uniform to
 * varied (12 kinds).
 *
 * Every actor is a small family of 7 parts, as a character with attachments is. At the app size
 * there are 64 actors and 448 parts. A frame moves every actor, places every part from the actor
 * it belongs to and fits the bounds of every actor around its parts. The follow walk goes from a
 * part to its actor and the bounds go from an actor to its parts.
 *
 * The groups vary two things apart from each other. Parts share one set of traits or are spread
 * over 12, and the actor is held by a relation or by a plain field in the table. The field is the
 * control. It has no list of parts, so the bounds are fitted in one walk over every part.
 *
 * The same workload is written for Flecs and Bevy in benches/native. All of them must reach the
 * same checksum, so a change to the work here has to be made there too.
 */
import { assert, bench } from '@pmndrs/labs';
import { createWorld, R, type Entity } from 'koota';
import { group } from '../../group';
import { COUNT } from '../../size';
import { warmWalks } from '../../warm-walks';
import { Bounds, Local, materials, Part, PartOf, Place, shapes, Velocity, World } from './traits';

const ACTORS = COUNT / 8;

type Vec2 = { x: number; y: number };

function createActors(kinds: 1 | 12, membership: 'relation' | 'field') {
  const byRelation = membership === 'relation';
  const world = createWorld();
  const actors = Array.from({ length: ACTORS }, (_, i) =>
    world.spawn(
      Place({ x: i + 0.5, y: 0.25, scale: 1.5 }),
      Velocity({ x: 0.5, y: 0.5 }),
      Bounds({ x: 0.5, y: 0.5 })
    )
  );
  // Parts are spawned a place at a time, so the parts of one actor are not neighbors.
  const parts = Array.from({ length: ACTORS * 7 }, (_, i) => {
    const kind = (Math.imul(i + 1, 0x85ebca6b) >>> 8) % kinds;
    const actor = actors[i % ACTORS];
    return world.spawn(
      Local({ x: (i % 5) + 0.5, y: (i % 3) + 0.25 }),
      World({ x: 0.5, y: 0.5 }),
      shapes[kind % 4],
      materials[Math.floor(kind / 4)],
      byRelation ? PartOf(actor) : Part({ actor })
    );
  });

  const move = () => {
    world.query(Place, Velocity).each((place, velocity) => {
      velocity.x -= place.x * 0.0625;
      velocity.y -= place.y * 0.0625;
      place.x += velocity.x;
      place.y += velocity.y;
    });
  };

  const places = world.query(R(Place));
  function followActor(local: Readonly<Vec2>, part: Vec2, actor: Entity) {
    const place = places.get(actor);
    part.x = place.x + local.x * place.scale;
    part.y = place.y + local.y * place.scale;
  }
  function followField(local: Readonly<Vec2>, part: Vec2, link: Readonly<{ actor: number }>) {
    followActor(local, part, link.actor as Entity);
  }
  const follow = byRelation
    ? () => world.query(R(Local), World, PartOf('*')).each(followActor)
    : () => world.query(R(Local), World, R(Part)).each(followField);

  // The bounds are the largest corner of the parts, which is the same in whatever order.
  const allBounds = world.query(Bounds);
  const corner = { x: 0.5, y: 0.5 };
  function fitPart(part: Readonly<Vec2>) {
    if (part.x > corner.x) corner.x = part.x;
    if (part.y > corner.y) corner.y = part.y;
  }
  function resetBounds(place: Readonly<Vec2>, bounds: Vec2) {
    bounds.x = place.x;
    bounds.y = place.y;
  }
  function fitByField(part: Readonly<Vec2>, link: Readonly<{ actor: number }>) {
    const bounds = allBounds.get(link.actor as Entity);
    if (part.x > bounds.x) bounds.x = part.x;
    if (part.y > bounds.y) bounds.y = part.y;
  }
  const fit = byRelation
    ? () => {
        for (let i = 0; i < actors.length; i++) {
          const place = places.get(actors[i]);
          corner.x = place.x;
          corner.y = place.y;
          world.query(PartOf(actors[i]), R(World)).each(fitPart);
          const bounds = allBounds.get(actors[i]);
          bounds.x = corner.x;
          bounds.y = corner.y;
        }
      }
    : () => {
        world.query(R(Place), Bounds).each(resetBounds);
        world.query(R(World), R(Part)).each(fitByField);
      };

  const frame = () => {
    move();
    follow();
    fit();
  };

  /** Sums in spawn order, so every engine and layout adds the same numbers alike. */
  const checksum = () => {
    let sum = 0;
    for (const actor of actors) {
      const bounds = actor.get(Bounds)!;
      sum += bounds.x + bounds.y * 2;
    }
    for (const part of parts) {
      const place = part.get(World)!;
      sum += place.x * 3 + place.y * 4;
    }
    return sum;
  };

  const check = () => {
    assert.equal(Number.isFinite(checksum()), true);
    return COUNT;
  };

  return { world, frame, move, follow, fit, checksum, check };
}

for (const kinds of [1, 12] as const) {
  for (const membership of ['relation', 'field'] as const) {
    const title = `actor parts ${COUNT}, ${kinds === 1 ? 'one kind' : '12 kinds'}, actor by ${membership}`;
    const tags = membership === 'relation' ? '@relation @hot @steady' : '@control';
    group(`${title} @actor-parts ${tags}`, () => {
      for (const [name, part] of [
        ['frame', 'frame'],
        ['move actors', 'move'],
        ['follow the actor', 'follow'],
        ['fit bounds', 'fit'],
      ] as const) {
        bench(name, function* () {
          warmWalks();
          const actors = createActors(kinds, membership);
          for (let i = 0; i < 96; i++) actors.frame();
          // The checksum that benches/native reaches after the same 96 frames
          assert.equal(actors.checksum(), COUNT === 512 ? 30263.307649013368 : 27375451.153441653);
          yield { bench: actors[part], snapshot: actors.check };
          actors.world.destroy();
        });
      }
    });
  }
}
