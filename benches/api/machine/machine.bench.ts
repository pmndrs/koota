import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, machine, trait } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';

group(`machine transitions ${COUNT} @machine @mutation`, () => {
  for (const observed of [false, true]) {
    bench(`enter two states${observed ? ' with query subscribers' : ''}`, function* () {
      warmTraits();
      const Idle = trait();
      const Loading = trait({ requestId: 0 });
      const Download = machine({ states: { Idle, Loading }, initial: Idle });
      const world = createWorld();
      const entities = Array.from({ length: COUNT }, () => world.spawn(Download));
      let transitions = 0;
      let events = 0;
      if (observed) {
        world.onTransition(Download, () => transitions++);
        world.onEnter([Loading], () => events++);
        world.onExit([Loading], () => events++);
      }

      yield {
        bench: () => {
          for (const entity of entities) {
            Download.enter(entity, Loading);
            Download.enter(entity, Idle);
          }
        },
        snapshot: () => {
          assert.equal(Download.current(entities[COUNT - 1]), Idle);
          assert.equal(entities[COUNT - 1].has(Loading), false);
          assert.equal(events, transitions);
          assert.equal(transitions > 0, observed);
          return entities.length;
        },
      };

      world.destroy();
    });
  }
});
