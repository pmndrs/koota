/**
 * Cold and dynamic: few mutations and many structural changes. Presence is the data.
 *
 * Agents hold one of three states as a tag, some are selected, and some target another agent
 * through a relation. At the app size there are 512 agents. A frame moves 32 to their next state,
 * selects 8, retargets 16 and then reads who is in which state. No field is written, so a change has no value to move.
 *
 * The first group declares no storage. The second stores the tags by entity id. An agent carries
 * no data, so a row has nothing to move and declaring is expected to gain nothing here. The last two give each
 * agent two traits it keeps for life and spread them over one kind or 12, which differ only in
 * fragmentation.
 */
import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, Not, relation, trait } from 'koota';
import { kindTraits } from '../../kinds';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';

// Every count below is a share of the bench size.
const MASK = COUNT - 1;

/** The frame with the tags as an app writes them, or stored by entity id. */
function benchAgents(tagsByEntity: boolean, kinds?: 1 | 12) {
  bench('frame', function* () {
    warmWalks();
    warmTraits();
    const tag = () => (tagsByEntity ? trait().setStorage('sparse') : trait());
    const IsIdle = tag();
    const IsAlert = tag();
    const IsFleeing = tag();
    const IsSelected = tag();
    const Targeting = relation({ exclusive: true });
    const states = [IsIdle, IsAlert, IsFleeing];
    const world = createWorld();
    // States start out mixed, so the walks reach about the same number of agents every frame.
    const state = Uint8Array.from(
      { length: COUNT },
      (_, i) => (Math.imul(i + 1, 0x9e3779b1) >>> 8) % 3
    );
    const agents = Array.from({ length: COUNT }, (_, i) =>
      kinds === undefined
        ? world.spawn(states[state[i]])
        : world.spawn(states[state[i]], ...kindTraits(i, kinds))
    );
    const selected = new Uint8Array(COUNT);
    let frames = 0;
    let counted = 0;
    function count() {
      counted++;
    }
    // Odd strides visit every agent, in an order unlike the order they were spawned in. The
    // frame number wraps so every index stays a small integer.
    const frame = () => {
      const f = frames;
      frames = (frames + 1) & MASK;
      for (let i = 0; i < COUNT / 16; i++) {
        const index = ((((f * (COUNT / 16)) & MASK) + i) * 2731) & MASK;
        const current = state[index];
        const next = current === 2 ? 0 : current + 1;
        agents[index].remove(states[current]);
        agents[index].add(states[next]);
        state[index] = next;
      }
      for (let i = 0; i < COUNT / 64; i++) {
        const leaving = (((((f - 1) * (COUNT / 64)) & MASK) + i) * 1365) & MASK;
        const entering = ((((f * (COUNT / 64)) & MASK) + i) * 1365) & MASK;
        agents[leaving].remove(IsSelected);
        selected[leaving] = 0;
        agents[entering].add(IsSelected);
        selected[entering] = 1;
      }
      for (let i = 0; i < COUNT / 32; i++) {
        const leaving = (((((f - 1) * (COUNT / 32)) & MASK) + i) * 3277) & MASK;
        const entering = ((((f * (COUNT / 32)) & MASK) + i) * 3277) & MASK;
        agents[leaving].remove(Targeting(agents[(leaving + 1) & MASK]));
        agents[entering].add(Targeting(agents[(entering + 1) & MASK]));
      }
      counted = 0;
      world.query(IsAlert, Not(IsSelected)).each(count);
      world.query(IsFleeing, Not(IsSelected)).each(count);
      world.query(Targeting('*'), Not(IsIdle)).each(count);
    };
    // What the frame before the first one would have left behind, so every frame undoes one.
    for (let i = 0; i < COUNT / 64; i++) {
      const index = ((COUNT - COUNT / 64 + i) * 1365) & MASK;
      agents[index].add(IsSelected);
      selected[index] = 1;
    }
    for (let i = 0; i < COUNT / 32; i++) {
      const index = ((COUNT - COUNT / 32 + i) * 3277) & MASK;
      agents[index].add(Targeting(agents[(index + 1) & MASK]));
    }
    for (let i = 0; i < 32; i++) frame();

    yield {
      bench: frame,
      snapshot: () => {
        assert.equal(world.query(IsSelected).length, COUNT / 64);
        assert.equal(world.query(Targeting('*')).length, COUNT / 32);
        let expected = 0;
        for (let i = 0; i < COUNT; i++) {
          assert.equal(agents[i].has(states[state[i]]), true);
          if (state[i] !== 0 && selected[i] === 0) expected++;
          if (state[i] !== 0 && agents[i].has(Targeting('*'))) expected++;
        }
        assert.equal(counted, expected);
        return COUNT;
      },
    };
    world.destroy();
  });
}

group(`agent states ${COUNT} @agent-states @cold @dynamic`, () => benchAgents(false));
group(`agent states ${COUNT}, tags by entity id @agent-states @declared`, () => benchAgents(true));
for (const kinds of [1, 12] as const) {
  const title = `agent states ${COUNT}, ${kinds === 1 ? 'one kind' : '12 kinds'}`;
  group(`${title} @agent-states @kinds`, () => benchAgents(false, kinds));
}
