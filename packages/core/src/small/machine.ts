// @ts-nocheck
import { assertsEnabled } from '../build-flags';
import { $internal } from '../internal';
import { ID, isAlive, space } from './space';
import { trait } from './trait';
import { change, has, run } from './world';

/** A machine is a tag whose entities hold one of its states. A state comes and goes by design. */
export function machine({ states, initial, transitions }) {
  const members = Object.values(states);
  if (members.length === 0 || new Set(members).size !== members.length)
    throw new Error('Koota: [MACHINE_STATES] States must be nonempty and distinct.');
  if (!members.includes(initial))
    throw new Error('Koota: [MACHINE_INITIAL] The initial state must be a member with defaults.');
  const marker = trait();
  const def = marker[$internal];
  const machine = {
    def,
    states: members.map((state) => state[$internal]),
    initial: initial[$internal],
    edges:
      transitions &&
      new Map(
        Object.entries(transitions).map(([key, to]) => [
          states[key][$internal],
          to.map((state) => state[$internal]),
        ])
      ),
  };
  for (const state of machine.states) {
    if (state.machine)
      throw new Error('Koota: [MACHINE_MEMBER_TAKEN] A trait belongs to one machine.');
    state.machine = machine;
    state.loose = true;
  }
  def.machine = machine;
  def.loose = true;
  return Object.assign(marker, {
    states: Object.freeze({ ...states }),
    current(...args) {
      return currentOf(machine, args.at(-1))?.trait;
    },
    enter(...args) {
      const state = args.pop();
      const entity = args.pop();
      const world = args[0] ?? space.owners[(entity & ID) >>> 10];
      const to = (Array.isArray(state) ? state[0] : state)[$internal];
      if (to?.machine !== machine || to === def)
        throw new Error('Koota: [MACHINE_STATE] The state is not a member.');
      run(world, enterNow, entity, to, state[1]);
    },
  });
}

export function currentOf(machine, entity) {
  if (has(entity, machine.def))
    for (const state of machine.states) if (has(entity, state)) return state;
}

function enterNow(world, entity, to, value) {
  if (isAlive(entity)) transition(world, entity, to, value, [], [], []);
}

/** Enters a state together with any other traits the entity gains and loses. */
export function transition(world, entity, to, value, adds, values, drops) {
  const { machine } = to;
  const from = currentOf(machine, entity);
  if (from === undefined) {
    adds.push(machine.def);
    values.push(undefined);
  } else {
    const allowed = machine.edges?.get(from);
    if (machine.edges !== undefined && !allowed?.includes(to)) {
      if (assertsEnabled)
        throw new Error('Koota: [MACHINE_ILLEGAL_TRANSITION] The machine has no such transition.');
      return;
    }
    drops.push(from);
  }
  adds.push(to);
  values.push(to.makes ? to.make(value) : value);
  tellTransition(world, entity, machine, from, to, () => change(world, entity, adds, values, drops));
}

/** Listeners hear of a transition with the record it replaced, once the work is done. */
export function tellTransition(world, entity, machine, from, to, work) {
  const calls = world.transitions.get(machine);
  if (calls === undefined || calls.size === 0) return work();
  const s = (entity & ID) << 1;
  const previous =
    from && from.type !== 'tag' ? from.read(from.pages[space.at[s]], space.at[s + 1]) : undefined;
  const heard = [...calls];
  work();
  for (const [call, only] of heard)
    if (only === undefined || only === entity) call(entity, from?.trait, to?.trait, previous);
}
