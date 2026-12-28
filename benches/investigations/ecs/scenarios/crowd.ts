/**
 * The frame of scenarios/crowd as the comparison runs it. Queries are kept outside the frame and
 * the walk over everyone reads the columns, as the systems of the other engines do.
 */
import { assert } from '@pmndrs/labs';
import { createWorld, Not, R, type Entity, type World } from 'koota';
import {
  Awareness,
  effects,
  Fatigue,
  flags as tags,
  Health,
  IsAlert,
  IsFleeing,
  IsGrounded,
  IsSelected,
  IsVisible,
  Position,
  Stamina,
  states,
  Velocity,
} from '../../../scenarios/crowd/traits';
import { COUNT } from '../../../size';

// Every count below is a share of the bench size.
const MASK = COUNT - 1;

type Vector = { x: number; y: number };

/** The walks of a frame. Draw answers how many numbers it wrote. */
export type Walks = (
  world: World,
  drawn: Float64Array
) => {
  move: () => void;
  draw: () => number;
  think: () => void;
};

const cachedWalks: Walks = (world, drawn) => {
  const moving = world.query(Position, R(Velocity));
  const seen = world.query(R(Position), IsVisible);
  const tiring = world.query(R(Velocity), Fatigue, IsFleeing);
  const noticing = world.query(Awareness, IsAlert, Not(IsSelected));
  let drawnCount = 0;
  function put(position: Readonly<Vector>) {
    drawn[drawnCount++] = position.x;
    drawn[drawnCount++] = position.y;
  }
  function tire(velocity: Readonly<Vector>, fatigue: { value: number }) {
    fatigue.value += velocity.x + velocity.y;
  }
  function notice(awareness: { level: number }) {
    awareness.level++;
  }
  return {
    move() {
      for (const { table } of moving.tables()) {
        const [position, velocity] = table.columns;
        const { count } = table;
        for (let row = 0; row < count; row++) {
          position.x[row] += velocity.x[row];
          position.y[row] += velocity.y[row];
        }
      }
    },
    draw() {
      drawnCount = 0;
      seen.each(put);
      return drawnCount;
    },
    think() {
      tiring.each(tire);
      noticing.each(notice);
    },
  };
};

export function createScenario(storage?: 'table' | 'sparse', walks = cachedWalks) {
  if (storage) for (const tag of tags) tag.setStorage(storage);

  const world = createWorld();
  const state = new Uint8Array(COUNT);
  const selected = new Uint8Array(COUNT);
  const grounded = new Uint8Array(COUNT);
  const visible = new Uint8Array(COUNT);
  // One bit per status effect.
  const afflicted = new Uint8Array(COUNT);
  const agents: Entity[] = [];
  // Halves and quarters add without rounding, so the checks are exact in any walk order.
  for (let i = 0; i < COUNT; i++) {
    const mix = Math.imul(i + 1, 0x9e3779b1) >>> 0;
    state[i] = (mix >>> 8) % 3;
    grounded[i] = (mix >>> 20) & 1;
    const agent = world.spawn(
      Position({ x: i + 0.5, y: 0.25 }),
      Velocity({ x: 0.5, y: 0.25 }),
      Fatigue,
      Awareness,
      Health,
      Stamina,
      states[state[i]]
    );
    if (grounded[i] === 1) agent.add(IsGrounded);
    afflicted[i] = (mix >>> 21) & 15;
    for (let k = 0; k < 4; k++) if ((afflicted[i] >>> k) & 1) agent.add(effects[k]);
    agents.push(agent);
  }
  // What the frames before the first one would have left behind, so every frame undoes one.
  for (let i = 0; i < COUNT / 64; i++) {
    const index = ((COUNT - COUNT / 64 + i) * 1365) & MASK;
    agents[index].add(IsSelected);
    selected[index] = 1;
  }
  for (let i = COUNT / 4; i < COUNT; i++) {
    const index = (i * 683) & MASK;
    agents[index].add(IsVisible);
    visible[index] = 1;
  }

  // How many agents each flagged walk reaches, kept up to date as the flags change, so the
  // totals the walks leave in the traits can be checked.
  let fleeing = 0;
  let watchful = 0;
  for (let i = 0; i < COUNT; i++) {
    if (state[i] === 2) fleeing++;
    if (state[i] === 1 && selected[i] === 0) watchful++;
  }
  const expected = new Float64Array(2);

  let frames = 0;
  // Odd strides visit every agent, in an order unlike the order they were spawned in. The frame
  // number wraps so every index stays a small integer.
  const changeFlags = () => {
    const f = frames;
    frames = (frames + 1) & MASK;
    for (let i = 0; i < COUNT / 32; i++) {
      const index = ((((f * (COUNT / 32)) & MASK) + i) * 2731) & MASK;
      const current = state[index];
      const next = current === 2 ? 0 : current + 1;
      agents[index].remove(states[current]);
      agents[index].add(states[next]);
      state[index] = next;
      if (current === 2) fleeing--;
      else if (next === 2) fleeing++;
      if (selected[index] === 0) {
        if (current === 1) watchful--;
        else if (next === 1) watchful++;
      }
    }
    for (let i = 0; i < COUNT / 64; i++) {
      const leaving = (((((f - 1) * (COUNT / 64)) & MASK) + i) * 1365) & MASK;
      const entering = ((((f * (COUNT / 64)) & MASK) + i) * 1365) & MASK;
      agents[leaving].remove(IsSelected);
      selected[leaving] = 0;
      if (state[leaving] === 1) watchful++;
      agents[entering].add(IsSelected);
      selected[entering] = 1;
      if (state[entering] === 1) watchful--;
    }
    for (let i = 0; i < COUNT / 64; i++) {
      const index = ((((f * (COUNT / 64)) & MASK) + i) * 3277) & MASK;
      if (grounded[index] === 1) agents[index].remove(IsGrounded);
      else agents[index].add(IsGrounded);
      grounded[index] ^= 1;
    }
    // Each effect goes its own way through the agents, so they combine freely.
    for (let k = 0; k < 4; k++) {
      for (let i = 0; i < COUNT / 64; i++) {
        const index = ((((f * (COUNT / 64)) & MASK) + i) * (1171 + 706 * k)) & MASK;
        if ((afflicted[index] >>> k) & 1) agents[index].remove(effects[k]);
        else agents[index].add(effects[k]);
        afflicted[index] ^= 1 << k;
      }
    }
    // An agent stays visible for 48 frames, so three in four are visible at any time.
    for (let i = 0; i < COUNT / 64; i++) {
      const leaving = (((((f - 48) * (COUNT / 64)) & MASK) + i) * 683) & MASK;
      const entering = ((((f * (COUNT / 64)) & MASK) + i) * 683) & MASK;
      agents[leaving].remove(IsVisible);
      visible[leaving] = 0;
      agents[entering].add(IsVisible);
      visible[entering] = 1;
    }
  };

  let moves = 0;
  // The visible agents go to a buffer, as they would on their way to a renderer. The other two
  // walks write what they work out to a trait of the agent, as a system does.
  const drawn = new Float64Array(COUNT * 2);
  let drawnCount = 0;
  const { move, draw, think } = walks(world, drawn);
  const moveAll = () => {
    move();
    moves++;
  };
  const walkFlagged = () => {
    drawnCount = draw();
    think();
    expected[0] += fleeing;
    expected[1] += watchful;
  };

  const frame = () => {
    changeFlags();
    moveAll();
    walkFlagged();
  };

  /** Compares the world and one fresh pass of the flagged walks with the flags kept on the side. */
  const check = () => {
    walkFlagged();
    const travelled = moves * 0.5;
    let expectedDrawn = 0;
    let visibleCount = 0;
    let fatigue = 0;
    let awareness = 0;
    for (let i = 0; i < COUNT; i++) {
      const agent = agents[i];
      const x = i + 0.5 + travelled;
      assert.equal(agent.get(Position)!.x, x);
      assert.equal(agent.has(states[state[i]]), true);
      assert.equal(agent.has(IsSelected), selected[i] === 1);
      assert.equal(agent.has(IsGrounded), grounded[i] === 1);
      assert.equal(agent.has(IsVisible), visible[i] === 1);
      for (let k = 0; k < 4; k++)
        assert.equal(agent.has(effects[k]), ((afflicted[i] >>> k) & 1) === 1);
      assert.equal(agent.get(Health)!.value, 100);
      assert.equal(agent.get(Stamina)!.value, 1);
      if (visible[i] === 1) {
        visibleCount++;
        expectedDrawn += x + 0.25 + moves * 0.25;
      }
      fatigue += agent.get(Fatigue)!.value;
      awareness += agent.get(Awareness)!.level;
    }
    let drawnSum = 0;
    for (let i = 0; i < drawnCount; i++) drawnSum += drawn[i];
    assert.equal(visibleCount, (COUNT * 3) / 4);
    assert.equal(drawnCount, 2 * visibleCount);
    assert.equal(drawnSum, expectedDrawn);
    // Each walk adds three quarters to every fleeing agent and one to every watchful one.
    assert.equal(fatigue, expected[0] * 0.75);
    assert.equal(awareness, expected[1]);
    return COUNT;
  };

  const checksum = () => {
    let fatigue = 0,
      awareness = 0,
      flags = 0;
    for (const [i, agent] of agents.entries()) {
      fatigue += agent.get(Fatigue)!.value;
      awareness += agent.get(Awareness)!.level;
      for (const [k, tag] of tags.entries()) if (agent.has(tag)) flags += (i + 1) * (1 << k);
    }
    return [drawn.subarray(0, drawnCount).reduce((x, y) => x + y, 0), fatigue, awareness, flags];
  };

  return { frame, checksum, check, storage: () => tags.map((t) => t.storage) };
}
