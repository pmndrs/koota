/**
 * Changing tags and targets should be cheap even when several queries depend on them.
 * Time the edits and the filtered walks separately to see which cost grew.
 *
 * Dimensions: light and cold data, uniform and dynamic traits, one target that is rewired,
 * headless.
 * Axes tested: traits from uniform to varied (12 kinds).
 *
 * Agents hold one of three states as a tag, some are selected, and some target another agent
 * through a relation. At the app size there are 512 agents. A frame moves 32 to their next
 * state, selects 8, retargets 16 and then reads who is in which state. No field is written.
 *
 * Every agent keeps two data traits for life. They form one kind in the first group and 12 in
 * the second, so a row carries the same amount of data in both groups.
 */
import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, Not, system } from 'koota';
import { kindTraits } from '../../kinds';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';
import { IsAlert, IsFleeing, IsIdle, IsSelected, states, Targeting } from './traits';

// Every count below is a share of the bench size.
const MASK = COUNT - 1;

type State = ReturnType<typeof createAgents>;

// Odd strides visit every agent, in an order unlike the order they were spawned in. The
// frame number wraps so every index stays a small integer.
const changeStates = system((_, state: State) => {
  const { agents, stateOf, selected } = state;
  const f = state.frames;
  state.frames = (f + 1) & MASK;
  for (let i = 0; i < COUNT / 16; i++) {
    const index = ((((f * (COUNT / 16)) & MASK) + i) * 2731) & MASK;
    const current = stateOf[index];
    const next = current === 2 ? 0 : current + 1;
    agents[index].remove(states[current]);
    agents[index].add(states[next]);
    stateOf[index] = next;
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
});

const countStates = system((world, state: State) => {
  const count = () => {
    state.counted++;
  };
  state.counted = 0;
  world.query(IsAlert, Not(IsSelected)).each(count);
  world.query(IsFleeing, Not(IsSelected)).each(count);
  world.query(Targeting('*'), Not(IsIdle)).each(count);
});

const frame = system((world, state: State) => {
  changeStates(world, state);
  countStates(world, state);
});

function createAgents(kinds: 1 | 12) {
  const world = createWorld();
  // States start out mixed, so the walks reach about the same number of agents every frame.
  const stateOf = Uint8Array.from(
    { length: COUNT },
    (_, i) => (Math.imul(i + 1, 0x9e3779b1) >>> 8) % 3
  );
  const agents = Array.from({ length: COUNT }, (_, i) =>
    world.spawn(states[stateOf[i]], ...kindTraits(i, kinds))
  );
  const selected = new Uint8Array(COUNT);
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
  return { world, agents, stateOf, selected, frames: 0, counted: 0 };
}

function check({ world, agents, stateOf, selected, frames, counted }: State) {
  assert.equal(world.query(IsSelected).length, COUNT / 64);
  assert.equal(world.query(Targeting('*')).length, COUNT / 32);
  let expected = 0;
  for (let i = 0; i < COUNT; i++) {
    assert.equal(agents[i].has(states[stateOf[i]]), true);
    assert.equal(agents[i].has(IsSelected), selected[i] === 1);
    if (stateOf[i] !== 0 && selected[i] === 0) expected++;
  }
  const start = ((frames - 1) * (COUNT / 32)) & MASK;
  for (let i = 0; i < COUNT / 32; i++) {
    const index = ((start + i) * 3277) & MASK;
    assert.equal(agents[index].targetFor(Targeting), agents[(index + 1) & MASK]);
    if (stateOf[index] !== 0) expected++;
  }
  assert.equal(counted, expected);
  return COUNT;
}

function benchAgents(kinds: 1 | 12) {
  for (const [name, run] of Object.entries({
    frame,
    'change states': changeStates,
    'count states': countStates,
  })) {
    bench(name, function* () {
      warmWalks();
      warmTraits();
      const state = createAgents(kinds);
      const { world } = state;
      // One full cycle of states, selections and targets gives the walks the same settled layout.
      for (let i = 0; i < 192; i++) frame(world, state);

      yield {
        bench: () => run(world, state),
        snapshot: () => {
          if (run === changeStates) countStates(world, state);
          return check(state);
        },
      };
      world.destroy();
    });
  }
}

group(`agent states ${COUNT}, one kind @agent-states @cold @dynamic @kinds`, () => benchAgents(1));
group(`agent states ${COUNT}, 12 kinds @agent-states @cold @dynamic @kinds`, () => benchAgents(12));
