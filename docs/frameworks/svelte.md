---
title: Svelte
description: Using Koota with Svelte
nav: 12
---

Koota comes with Svelte bindings in `koota/svelte`. They require Svelte 5 and return objects whose `current` property is reactive.

## Use Koota in your Svelte components

Provide a world in a parent component, then query for entities and observe their traits in its descendants.

```xml
<script>
  import { useQuery, useTrait } from 'koota/svelte'

  let { entity } = $props()

  // Reactively update whenever the query updates with new entities
  const rockets = useQuery(Position, Velocity)

  // Observes this entity's position trait and reactively updates when it changes
  // The entity is passed as a getter so the binding follows the prop
  const position = useTrait(() => entity, Position)
</script>

{#each rockets.current as entity (entity)}
  <RocketView {entity} />
{/each}
```

## Mutate the world with actions

Use actions to safely modify Koota from inside of Svelte in either effects or events.

```xml
<script>
  import { createActions } from 'koota'
  import { useActions } from 'koota/svelte'

  const actions = createActions((world) => ({
    spawnShip: (position) => world.spawn(Position(position), Velocity),
    destroyAllShips: () => world.query(Position, Velocity).destroyAll(),
  }))

  const { spawnShip, destroyAllShips } = useActions(actions)

  // Spawn three ships on mount
  $effect(() => {
    spawnShip({ x: 0, y: 1 })
    spawnShip({ x: 1, y: 0 })
    spawnShip({ x: 1, y: 1 })

    // Destroy all ships during cleanup
    return () => destroyAllShips()
  })
</script>

<!-- And destroy all ships on click! -->
<button onclick={destroyAllShips}>Boom!</button>
```

The rest of this page covers each binding in turn. Every `use*` binding reads a world from context, so call `provideWorld` in a parent component first.

## `provideWorld`

Provides a world through Svelte context and returns that world. Create the world outside the component or during component initialization so it remains stable, then call `provideWorld` during component initialization.

```xml
<script>
  import { createWorld } from 'koota'
  import { provideWorld } from 'koota/svelte'

  const world = provideWorld(createWorld())
</script>

<Game />
```

## `useWorld`

Returns the world from the nearest Koota context. It throws if no world has been provided.

```xml
<script>
  import { useWorld } from 'koota/svelte'

  const world = useWorld()

  $effect(() => {
    const entity = world.spawn()
    return () => entity.destroy()
  })
</script>
```

## `useQuery`

Returns an object whose reactive `current` property contains an array of matching entities sorted by id. It updates when entities enter or leave the query. To read or update trait data in bulk, run `world.query` inside an effect instead.

Pass query parameters variadically, or pass a getter when they depend on reactive state:

```xml
<script>
  import { useQuery } from 'koota/svelte'

  let { parent } = $props()

  const rockets = useQuery(Position, Velocity)
  const children = useQuery(() => [Position, ChildOf(parent)])
</script>

{#each rockets.current as entity (entity)}
  <RocketView {entity} />
{/each}
```

## `useQueryFirst`

Works like `useQuery`, but `current` contains only the first matching entity or `undefined`.

```xml
<script>
  import { useQueryFirst } from 'koota/svelte'

  const player = useQueryFirst(IsPlayer, Position)
</script>

{#if player.current}
  <View entity={player.current} />
{/if}
```

## `useTrait`

Observes a trait on an entity or world. `current` updates when the trait is added, removed, or changed, and is `undefined` when the target is nullish or does not have the trait.

The target is always a getter. The trait or relation pair can be passed directly or as a getter. Use a getter when a relation pair depends on reactive state.

```xml
<script>
  import { useTrait } from 'koota/svelte'

  let { entity, parent } = $props()

  const position = useTrait(() => entity, Position)
  const childData = useTrait(() => entity, () => ChildOf(parent))
</script>

{#if position.current}
  <div>Position: {position.current.x}, {position.current.y}</div>
{/if}
```

> [!NOTE]
>
> - Tags and relations without a store have no record, so the result is always `undefined`. Use `useTag` or `useHas` to observe presence.
> - For an [ordered relation](../advanced/relations.md#ordered-relations), `useTrait(() => parent, OrderedChildren).current` is a `readonly Entity[]` in relation order.

A nullish target is useful when combining `useTrait` with `useQueryFirst`.

```xml
<script>
  const entity = useQueryFirst(Position, Velocity)
  const position = useTrait(() => entity.current, Position)
</script>

{#if !entity.current}
  <div>No matching entity</div>
{:else if !position.current}
  <div>The entity no longer has Position</div>
{:else}
  <div>Position: {position.current.x}, {position.current.y}</div>
{/if}
```

## `useMachine`

Observes a [state machine](../advanced/machines.md) on an entity or world. `current` is the current state, or `undefined` when the target is nullish, destroyed or has no machine. It updates on every transition. Writes to a state's data do not trigger it, so use `useTrait` to observe those.

Pass the target as a getter. The machine can be passed directly or as a getter when it changes reactively.

```xml
<script>
  import { useMachine } from 'koota/svelte'
  import { AssetMachine, Loading } from './traits'

  let { entity } = $props()
  const state = useMachine(() => entity, AssetMachine)
</script>

{#if state.current === Loading}
  <div>Loading</div>
{/if}
```

## `useTag`

Observes a tag on an entity or world. `current` is `true` when the tag is present and `false` when it is absent or the target is nullish. Use `useHas` to observe the presence of data-bearing traits.

```xml
<script>
  import { useTag } from 'koota/svelte'

  let { entity } = $props()
  const isActive = useTag(() => entity, IsActive)
</script>

{#if isActive.current}
  <div>Active</div>
{/if}
```

## `useHas`

Observes the presence of a trait, relation pair or identifier on an entity or world. `current` is a boolean. Changes to a trait's value do not affect it.

```xml
<script>
  import { useHas } from 'koota/svelte'

  let { entity, parent } = $props()

  const hasHealth = useHas(() => entity, Health)
  const isChildOfParent = useHas(() => entity, () => ChildOf(parent))
  const hasAnyParent = useHas(() => entity, ChildOf('*'))
</script>

{#if hasHealth.current}
  <div>Has health</div>
{/if}
```

For identifiers, pass the identifier to observe any key or a key to observe that exact one.

```ts
const hasWireId = useHas(() => entity, WireId)
const isPlayer = useHas(() => entity, WireId(123))
```

## `useTraitEffect`

Runs a callback with the current trait value when its effect starts and again whenever the trait is added, removed, or changed. A missing or removed trait produces `undefined`. Reads inside the callback are untracked.

Unlike `useTrait`, the target getter must return an entity or world. It cannot return `null` or `undefined`.

```xml
<script>
  import { useTraitEffect, useWorld } from 'koota/svelte'

  let { entity, parent, move } = $props()

  useTraitEffect(() => entity, Position, (position) => {
    if (position) move(position.x, position.y)
  })

  useTraitEffect(() => entity, () => ChildOf(parent), (data) => {
    console.log('ChildOf data:', data)
  })

  const world = useWorld()
  useTraitEffect(() => world, GameState, (state) => {
    console.log('Game state:', state)
  })
</script>
```

## `useTarget`

Observes a relation or identifier on an entity or world. `current` is the first target entity for a relation or the key for an identifier. It is `undefined` when there is none or the source is nullish.

```xml
<script>
  import { useTarget } from 'koota/svelte'

  let { entity } = $props()
  const parent = useTarget(() => entity, ChildOf)
</script>

{#if parent.current}
  <div>Parent: {parent.current.id()}</div>
{:else}
  <div>No parent</div>
{/if}
```

```ts
const name = useTarget(() => entity, Name) // current is string | undefined
```

## `useTargets`

Observes a relation on an entity or world. `current` contains all target entities and is an empty array when none exist or the source target is nullish.

```xml
<script>
  import { useTargets } from 'koota/svelte'

  let { entity } = $props()
  const items = useTargets(() => entity, Contains)
</script>

<ul>
  {#each items.current as item (item)}
    <li>Item {item.id()}</li>
  {/each}
</ul>
```

## `useActions`

Calls an action initializer with the world from context and returns the bound actions. Use it with actions created by `createActions`.

```xml
<script>
  import { createActions } from 'koota'
  import { useActions } from 'koota/svelte'

  const playerActions = createActions((world) => ({
    spawnPlayer: () => world.spawn(IsPlayer),
    destroyAllPlayers: () => {
      for (const player of world.query(IsPlayer)) player.destroy()
    },
  }))

  const { spawnPlayer, destroyAllPlayers } = useActions(playerActions)
</script>

<button onclick={spawnPlayer}>Spawn player</button>
<button onclick={destroyAllPlayers}>Destroy all players</button>
```
