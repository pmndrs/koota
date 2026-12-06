---
title: State machines
description: Mutually exclusive traits with explicit transitions
nav: 8
---

A finite state machine groups ordinary traits into mutually exclusive states and declares the transitions between them. An entity with the machine holds exactly one of its states. States are traits and can have data.

```ts
import { machine, trait } from 'koota'

const Pending = trait()
const Loading = trait({ progress: 0 })
const Loaded = trait()

const AssetMachine = machine({
  states: { Pending, Loading, Loaded },
  // The state an entity starts in
  initial: Pending,
  // The states each state can move to
  transitions: {
    Pending: [Loading],
    Loading: [Pending, Loaded],
    Loaded: [Pending],
  },
})
```

Leave out `transitions` to allow every state to move to any other.

> [!IMPORTANT]
> Declare the machine before any of its states is used in a world, including through a query or subscription. Defining it alongside its states helps preserve that order.

## Entering and reading states

Spawn with the machine to enter its initial state. Use `enter` to transition between states and `current` to read the current state.

```ts
const entity = world.spawn(AssetMachine) // Starts in Pending

AssetMachine.enter(entity, Loading({ progress: 0.5 })) // Transitions to Loading
AssetMachine.current(entity) === Loading // true

// A state is a trait, so its data is read and written the same way
entity.get(Loading) // { progress: 0.5 }
entity.set(Loading, { progress: 0.75 })

AssetMachine.enter(entity, Loaded) // Transitions to Loaded
```

Adding a state trait is the same as entering it, and an entity can be spawned straight into any state.

```ts
entity.add(Pending) // Transitions to Pending

// Starts in Loading without entering Pending
world.spawn(Loading({ progress: 0.25 }))
```

A transition the table does not allow throws `[MACHINE_ILLEGAL_TRANSITION]` with [assertions](asserts.md) enabled, and otherwise does nothing.

> [!NOTE]
>
> - To let a state be entered again while it is current, include it in its own list, such as `Loading: [Loading, Loaded]`. Entering it again replaces its data with the supplied values and defaults.
> - Adding the current state is a no-op, and upserting it only updates its data.
> - The initial state must have defaults for all of its fields. Other states can have [required fields](../trait/introduction.md#required-fields).
> - A trait belongs to at most one machine. Several machines on one entity are independent.
> - In an [isolated world](../entity/introduction.md#isolated-worlds), `enter` and `current` take the world first, as in `AssetMachine.enter(world, entity, Loaded)`.

## Leaving a machine

Remove the machine itself to clear the entity's state.

```ts
entity.remove(AssetMachine)

AssetMachine.current(entity) // undefined
```

Removing the current state trait directly throws `[MACHINE_STATE_REQUIRED]`, since it would leave the machine without a state.

## Querying states

States are traits, so they are queried like traits. Query the machine itself to match an entity in any state.

```ts
// All assets currently loading
world.query(Loading).each((loading) => {
  loading.progress += 0.1
})

// Any state, with no data argument for AssetMachine
world.query(AssetMachine)

// Entities with no asset state
world.query(Not(AssetMachine))
```

A transition made inside a walk is deferred like any other structural change, so the entity keeps its state until the walk ends.

[Tracking modifiers](query-modifiers.md#tracking-modifiers) and [query lifecycle](../query/introduction.md#query-lifecycle) work with states too.

```ts
world.query(Added(Loading))

world.onEnter([Loading], (entity) => startRequest(entity))
world.onExit([Loading], (entity) => cancelRequest(entity))
```

> [!NOTE]
> These observe what an entity has, not how it got there. Entering and leaving a state between two reads is reported by neither `Added` nor `Removed`, and entering a state again while it is current causes no enter or exit. Use transition callbacks to observe every transition.

## Transition callbacks

Subscribe to each transition with `onTransition`, for every entity or for one.

```ts
const unsub = world.onTransition(AssetMachine, (entity, from, to, previous) => {
  // previous is the data of the state that was left
  if (from === Loading && previous && 'progress' in previous) {
    console.log('Stopped loading at', previous.progress)
  }
})

// Observes only this entity
entity.onTransition(AssetMachine, (entity, from, to) => {})
```

`from` is `undefined` when the machine is first added. `to` is `undefined` when the machine is removed or the entity is destroyed.

> [!NOTE]
>
> - Writing a state's data with `set` is not a transition.
> - `previous` is a snapshot for schema traits, the stored value for callback traits, and `undefined` for tags.
> - Transition callbacks run last, after the state traits' own `onRemove`, `onAdd` and `onChange` and after query `onEnter` and `onExit`.
> - A transition made from a callback is deferred and runs once the current one completes.

## React

`useMachine` returns the current state and rerenders on every transition.

```ts
import { useMachine } from 'koota/react'

const state = useMachine(entity, AssetMachine)
```

See the [React API](../frameworks/react.md#usemachine).

## Svelte

```ts
import { useMachine } from 'koota/svelte'

const state = useMachine(() => entity, AssetMachine)
state.current // The current state, or undefined
```

See the [Svelte API](../frameworks/svelte.md#usemachine).

## Errors

| Error                          | Meaning                                                         |
| ------------------------------ | --------------------------------------------------------------- |
| `[MACHINE_MULTIPLE_STATES]`    | One add or spawn call supplies different states of one machine. |
| `[MACHINE_ILLEGAL_TRANSITION]` | A transition is absent from the table, with assertions enabled. |
| `[MACHINE_STATE_REQUIRED]`     | Direct removal would leave the machine without a state.         |
| `[MACHINE_MEMBER_TAKEN]`       | A state already belongs to a machine.                           |
| `[MACHINE_REGISTERED]`         | A state was registered before the machine was declared.         |
| `[MACHINE_STATES]`             | States are empty, duplicated or not ordinary traits.            |
| `[MACHINE_INITIAL]`            | The initial state is not a state with defaults.                 |
| `[MACHINE_TRANSITIONS]`        | A table source or target is not a state.                        |
| `[MACHINE_STATE]`              | `enter` receives a trait that is not a state.                   |

Machines provide no clocks, guards or effects. Keep timed conditions and transition decisions in systems and actions.
