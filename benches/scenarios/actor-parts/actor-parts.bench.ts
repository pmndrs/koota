/**
 * With fixed parents, following an actor and finding its parts should both stay cheap
 * even when the parts occupy different tables.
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
 */
import { assert, bench } from '@pmndrs/labs';
import { createWorld, R, system, type Entity } from 'koota';
import { group } from '../../group';
import { COUNT } from '../../size';
import { warmWalks } from '../../warm-walks';
import { Bounds, Local, materials, Part, PartOf, Place, shapes, Velocity, World } from './traits';

const ACTORS = COUNT / 8;

type State = ReturnType<typeof createActors>;

const move = system((world) => {
  world.query(Place, Velocity).each((place, velocity) => {
    velocity.x -= place.x * 0.0625;
    velocity.y -= place.y * 0.0625;
    place.x += velocity.x;
    place.y += velocity.y;
  });
});

const follow = system((world, state: State) => {
  if (state.byRelation) {
    world.query(R(Local), World, PartOf('*')).each((local, part, actor) => {
      const place = state.places.get(actor);
      part.x = place.x + local.x * place.scale;
      part.y = place.y + local.y * place.scale;
    });
  } else {
    world.query(R(Local), World, R(Part)).each((local, part, link) => {
      const place = state.places.get(link.actor as Entity);
      part.x = place.x + local.x * place.scale;
      part.y = place.y + local.y * place.scale;
    });
  }
});

/** The bounds are the largest corner of the parts, which is the same in whatever order. */
const fit = system((world, state: State) => {
  if (state.byRelation) {
    const { actors, places, bounds, corner } = state;
    const fitPart = (part: Readonly<{ x: number; y: number }>) => {
      if (part.x > state.corner.x) state.corner.x = part.x;
      if (part.y > state.corner.y) state.corner.y = part.y;
    };
    for (const actor of actors) {
      const place = places.get(actor);
      corner.x = place.x;
      corner.y = place.y;
      world.query(PartOf(actor), R(World)).each(fitPart);
      const box = bounds.get(actor);
      box.x = corner.x;
      box.y = corner.y;
    }
  } else {
    world.query(R(Place), Bounds).each((place, box) => {
      box.x = place.x;
      box.y = place.y;
    });
    world.query(R(World), R(Part)).each((part, link) => {
      const box = state.bounds.get(link.actor as Entity);
      if (part.x > box.x) box.x = part.x;
      if (part.y > box.y) box.y = part.y;
    });
  }
});

const frame = system((world, state: State) => {
  move(world);
  follow(world, state);
  fit(world, state);
});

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
  return {
    world,
    actors,
    parts,
    byRelation,
    places: world.query(R(Place)),
    bounds: world.query(Bounds),
    corner: { x: 0.5, y: 0.5 },
  };
}

/** Sums in spawn order, so every engine and layout adds the same numbers alike. */
function checksum({ actors, parts }: State) {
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
}

function check(state: State) {
  assert.equal(Number.isFinite(checksum(state)), true);
  return COUNT;
}

for (const kinds of [1, 12] as const) {
  for (const membership of ['relation', 'field'] as const) {
    const title = `actor parts ${COUNT}, ${kinds === 1 ? 'one kind' : '12 kinds'}, actor by ${membership}`;
    const tags = membership === 'relation' ? '@relation @hot @steady' : '@control';
    group(`${title} @actor-parts ${tags}`, () => {
      for (const [name, run] of Object.entries({
        frame,
        'move actors': move,
        'follow the actor': follow,
        'fit bounds': fit,
      })) {
        bench(name, function* () {
          warmWalks();
          const state = createActors(kinds, membership);
          const { world } = state;
          for (let i = 0; i < 96; i++) frame(world, state);
          // The checksum after 96 frames, which pins the work a frame does
          assert.equal(checksum(state), COUNT === 512 ? 30263.307649013368 : 27375451.153441653);
          yield { bench: () => run(world, state), snapshot: () => check(state) };
          world.destroy();
        });
      }
    });
  }
}
