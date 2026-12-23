/**
 * Changing independent flags should leave the permanent data together so that walks
 * over the whole crowd stay fast.
 *
 * Dimensions: light and hot data, varied and dynamic traits, no links, headless.
 * Axes tested: none of the profile. The pinned controls check the storage Koota picks for the
 * flags.
 *
 * Every agent holds six data traits for life and is moved every frame. Each agent also holds one
 * of three states and may be selected, grounded, visible and under any of four status effects,
 * all as tags that change during play. At the app size there are 512 agents. A frame changes 16
 * states, 8 selections, 8 grounded tags, 16 visible tags and 32 status effects, in an order
 * unlike the spawn order. It then moves every agent, copies the visible ones to a render buffer,
 * tires the fleeing ones and makes the alert ones more aware, each result written to a trait of
 * the agent. A walk marks the traits it only reads.
 *
 * The tags are independent, so the agents end up spread over up to 384 sets of traits, most of them
 * holding one or two agents, with neighbours rarely in the same one. Five of the tags pick no
 * walk. They are only asked about by entity. This is the shape that favours storing a tag by
 * entity id: it changes often, on entities that carry data, and nothing walks by it.
 *
 * The first group is the scenario. Koota sees the tags split the agents and stores them by entity
 * id. The agents then share one archetype, a flag change moves nothing and a walk picked by a flag
 * visits the rows marked for it.
 *
 * The other groups are controls for that choice and pin the tags. In tables, every flag change
 * moves a row of six values and every walk goes through hundreds of archetypes. The scenario
 * should stay level with the faster pin. The benches split the frame into its flag changes and its
 * walks.
 */
import { assert, bench } from '@pmndrs/labs';
import { createWorld, Not, R, trait, type Entity } from 'koota';
import { group } from '../../group';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';

// Every count below is a share of the bench size.
const MASK = COUNT - 1;

type Vector = { x: number; y: number };

function createCrowd(pinned?: 'table' | 'sparse') {
  const tag = () => (pinned ? trait().setStorage(pinned) : trait());
  const IsIdle = tag();
  const IsAlert = tag();
  const IsFleeing = tag();
  const IsSelected = tag();
  const IsGrounded = tag();
  const IsVisible = tag();
  const states = [IsIdle, IsAlert, IsFleeing];
  // Status effects come and go on their own and no walk is picked by one.
  const effects = [tag(), tag(), tag(), tag()];

  const Position = trait({ x: 0, y: 0 });
  const Velocity = trait({ x: 0, y: 0 });
  const Fatigue = trait({ value: 0 });
  const Awareness = trait({ level: 0 });
  const Health = trait({ value: 100 });
  const Stamina = trait({ value: 1 });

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
  function move(position: Vector, velocity: Readonly<Vector>) {
    position.x += velocity.x;
    position.y += velocity.y;
  }
  const moveAll = () => {
    world.query(Position, R(Velocity)).each(move);
    moves++;
  };

  // The visible agents go to a buffer, as they would on their way to a renderer.
  const drawn = new Float64Array(COUNT * 2);
  let drawnCount = 0;
  function draw(position: Readonly<Vector>) {
    drawn[drawnCount++] = position.x;
    drawn[drawnCount++] = position.y;
  }
  // The other two walks write what they work out to a trait of the agent, as a system does.
  function tire(velocity: Readonly<Vector>, fatigue: { value: number }) {
    fatigue.value += velocity.x + velocity.y;
  }
  function notice(awareness: { level: number }) {
    awareness.level++;
  }
  const walkFlagged = () => {
    drawnCount = 0;
    world.query(R(Position), IsVisible).each(draw);
    world.query(R(Velocity), Fatigue, IsFleeing).each(tire);
    world.query(Awareness, IsAlert, Not(IsSelected)).each(notice);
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

  return { world, frame, changeFlags, moveAll, walkFlagged, check };
}

for (const [title, pinned] of [
  [`crowd ${COUNT} @crowd @fragmented`, undefined],
  [`crowd ${COUNT}, tags pinned to tables @crowd @control @pinned`, 'table'],
  [`crowd ${COUNT}, tags pinned to entity ids @crowd @control @pinned`, 'sparse'],
] as const) {
  group(title, () => {
    for (const [name, part] of [
      ['frame', 'frame'],
      ['flag changes', 'changeFlags'],
      ['walk all', 'moveAll'],
      ['walk flagged', 'walkFlagged'],
    ] as const) {
      bench(name, function* () {
        warmWalks();
        warmTraits();
        const crowd = createCrowd(pinned);
        // Enough frames for every agent to have changed each of its flags at least once.
        for (let i = 0; i < 96; i++) crowd.frame();

        yield { bench: crowd[part], snapshot: crowd.check };
        crowd.world.destroy();
      });
    }
  });
}
