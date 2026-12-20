---
title: React
description: Using Koota with React
nav: 11
---

Koota comes with React hooks and components in `koota/react`. Components read the world through hooks and rerender when what they read changes.

## Use Koota in your React components

Provide a world, query for entities and observe their traits.

```jsx
import { WorldProvider, useQuery, useTrait } from 'koota/react'

// Wrap your app in WorldProvider
createRoot(document.getElementById('root')).render(
  <WorldProvider world={world}>
    <App />
  </WorldProvider>
)

function RocketRenderer() {
  // Reactively update whenever the query updates with new entities
  const rockets = useQuery(Position, Velocity)
  return rockets.map((entity) => <RocketView key={entity} entity={entity} />)
}

function RocketView({ entity }) {
  // Observes this entity's position trait and reactively updates when it changes
  const position = useTrait(entity, Position)
  return <div style={{ position: 'absolute', left: position?.x ?? 0, top: position?.y ?? 0 }}>🚀</div>
}
```

## Mutate the world with actions

Use actions to safely modify Koota from inside of React in either effects or events.

```jsx
import { createActions } from 'koota'
import { useActions } from 'koota/react'

const actions = createActions((world) => ({
  spawnShip: (position) => world.spawn(Position(position), Velocity),
  destroyAllShips: () => world.query(Position, Velocity).destroyAll(),
}))

function DoomButton() {
  const { spawnShip, destroyAllShips } = useActions(actions)

  // Spawn three ships on mount
  useEffect(() => {
    spawnShip({ x: 0, y: 1 })
    spawnShip({ x: 1, y: 0 })
    spawnShip({ x: 1, y: 1 })

    // Destroy all ships during cleanup
    return () => destroyAllShips()
  }, [])

  // And destroy all ships on click!
  return <button onClick={destroyAllShips}>Boom!</button>
}
```

Or access the world directly and use it.

```jsx
import { useWorld } from 'koota/react'

const world = useWorld()

useEffect(() => {
  const entity = world.spawn(Velocity, Position)
  return () => entity.destroy()
}, [world])
```

The rest of this page covers each hook and component in turn. Every hook reads a world from context, so render them under a `WorldProvider`.

## `WorldProvider`

Provides a world to descendant components. Create the world outside the component tree so it remains stable across renders.

```jsx
import { createWorld } from 'koota'
import { WorldProvider } from 'koota/react'

const world = createWorld()

export function App() {
  return (
    <WorldProvider world={world}>
      <Game />
    </WorldProvider>
  )
}
```

### Creating a world in a component

When a component owns the world, create it in a layout effect and destroy it in the cleanup. Clear the state in the same cleanup.

```jsx
import { useLayoutEffect, useState } from 'react'
import { createWorld } from 'koota'
import { WorldProvider } from 'koota/react'

export function Game({ children }) {
  const [world, setWorld] = useState(null)

  useLayoutEffect(() => {
    const world = createWorld()
    setWorld(world)
    return () => {
      setWorld(null)
      world.destroy()
    }
  }, [])

  if (!world) return null
  return <WorldProvider world={world}>{children}</WorldProvider>
}
```

> [!NOTE]
>
> - React runs the cleanup on unmount, when Strict Mode replays effects and when an `<Activity>` hides the subtree. The effect then makes a new world, which starts empty.
> - Destroying a world is final, so clearing the state is what keeps children from using the destroyed world. For the same reason, never destroy a world in the cleanup of an effect that did not create it.
> - Children can still clean up after the world is gone. Prefer the world forms in cleanups, such as `world.destroy(entity)` and `world.remove(entity, Trait)`, which do nothing on a destroyed world.

## `useWorld`

Returns the world from the nearest `WorldProvider`. It throws if no world has been provided.

```jsx
import { useEffect } from 'react'
import { useWorld } from 'koota/react'

function SpawnOnMount() {
  const world = useWorld()

  useEffect(() => {
    const entity = world.spawn()
    return () => entity.destroy()
  }, [world])

  return null
}
```

## `useQuery`

Returns an array of the entities that match the query, sorted by id. The component rerenders when entities enter or leave the query, and the array is replaced only then. To read or update trait data in bulk, run `world.query` inside an effect or frame callback instead.

```jsx
import { useQuery } from 'koota/react'

function RocketList() {
  const rockets = useQuery(Position, Velocity)

  return rockets.map((entity) => <RocketView key={entity} entity={entity} />)
}
```

## `useQueryFirst`

Works like `useQuery`, but returns only the first matching entity or `undefined`.

```jsx
import { useQueryFirst } from 'koota/react'

function PlayerView() {
  const player = useQueryFirst(IsPlayer, Position)
  return player ? <View entity={player} /> : null
}
```

## `useTrait`

Observes a trait on an entity or world. It returns the current trait record and rerenders when the trait is added, removed, or changed. The result is `undefined` when the target is nullish or does not have the trait.

```jsx
import { useTrait } from 'koota/react'

function PositionView({ entity, parent }) {
  const position = useTrait(entity, Position)
  const childData = useTrait(entity, ChildOf(parent))

  if (!position) return null
  return (
    <div>
      Position: {position.x}, {position.y}
    </div>
  )
}
```

> [!NOTE]
>
> - Relation pairs are supported for relations with store data.
> - Tags and relations without a store have no record, so the result is always `undefined`. Use `useTag` or `useHas` to observe presence.
> - For an [ordered relation](../advanced/relations.md#ordered-relations), `useTrait(parent, OrderedChildren)` returns a `readonly Entity[]` in relation order.

A nullish target is useful when combining `useTrait` with `useQueryFirst` without calling hooks conditionally.

```jsx
const entity = useQueryFirst(Position, Velocity)
const position = useTrait(entity, Position)

if (!entity) return <div>No matching entity</div>
if (!position) return <div>The entity no longer has Position</div>

return (
  <div>
    Position: {position.x}, {position.y}
  </div>
)
```

## `useTag`

Observes a tag on an entity or world. It returns `true` when the tag is present and `false` when it is absent or the target is nullish. Use `useHas` to observe the presence of data-bearing traits.

```jsx
import { useTag } from 'koota/react'

function ActiveIndicator({ entity }) {
  const isActive = useTag(entity, IsActive)
  return isActive ? <div>Active</div> : null
}
```

## `useHas`

Observes a trait, relation pair, identifier type or identifier term on an entity or world. It returns `false` when absent or the source is nullish. Changes to trait data do not affect it.

```jsx
import { useHas } from 'koota/react'

function Status({ entity, parent }) {
  const hasHealth = useHas(entity, Health)
  const isChildOfParent = useHas(entity, ChildOf(parent))
  const hasAnyParent = useHas(entity, ChildOf('*'))

  return hasHealth ? <div>Has health</div> : null
}
```

For identifiers, pass the type to observe presence or a term to observe an exact key. Replacing a key keeps presence true and updates the matching terms. Inline terms do not need memoization.

```ts
const hasWireId = useHas(entity, WireId)
const isPlayer = useHas(entity, WireId(123))
```

## `useMachine`

Returns the current state of a [state machine](../advanced/machines.md), or `undefined` when the target has none. It rerenders on every transition. The target can be an entity, a world, `null` or `undefined`.

```jsx
import { useMachine } from 'koota/react'

function AssetStatus({ entity }) {
  const state = useMachine(entity, AssetMachine)

  if (state === Pending) return <span>Pending</span>
  if (state === Loading) return <span>Loading</span>
  if (state === Loaded) return <span>Loaded</span>
  return <span>No asset loading state</span>
}
```

## `useTraitEffect`

Runs a callback with the current trait value when the effect starts and again whenever the trait is added, removed, or changed. A missing or removed trait produces `undefined`. Use it to synchronize imperative objects without rerendering the component for each change.

Unlike `useTrait`, the target must be an entity or world. It cannot be `null` or `undefined`.

```jsx
import { useTraitEffect } from 'koota/react'

function SyncTraits({ entity, parent, world, meshRef }) {
  useTraitEffect(entity, Position, (position) => {
    if (position) meshRef.current.position.copy(position)
  })

  useTraitEffect(entity, ChildOf(parent), (data) => {
    console.log('ChildOf data:', data)
  })

  useTraitEffect(world, GameState, (state) => {
    console.log('Game state:', state)
  })

  return null
}
```

## `useTarget`

Observes a relation or identifier on an entity or world. It returns the first target entity for a relation or the scalar key for an identifier. The result is `undefined` when no target exists or the source is nullish or destroyed.

```jsx
import { useTarget } from 'koota/react'

function ParentDisplay({ entity }) {
  const parent = useTarget(entity, ChildOf)
  return parent ? <div>Parent: {parent.id()}</div> : <div>No parent</div>
}
```

Identifier keys retain their inferred type. The hook follows assignment, replacement and removal, and world targets remain subscribed across resets.

```ts
import { identifier } from 'koota'

const Name = identifier()
const WireId = identifier<number>()

function PlayerLabel({ entity }) {
  const name = useTarget(entity, Name) // string | undefined
  const wireId = useTarget(entity, WireId) // number | undefined
  // ...
}
```

Use `useQueryFirst(WireId(123))` for the reverse direction, observing the entity that owns a key. The returned entity can be passed directly to `useTarget` or `useHas`.

## `useTargets`

Observes a relation on an entity or world. It returns all target entities and returns an empty array when none exist or the source target is nullish.

```jsx
import { useTargets } from 'koota/react'

function Inventory({ entity }) {
  const items = useTargets(entity, Contains)

  return (
    <ul>
      {items.map((item) => (
        <li key={item}>Item {item.id()}</li>
      ))}
    </ul>
  )
}
```

## `useActions`

Calls an action initializer with the world from context and returns the bound actions. Use it with actions created by `createActions`.

```jsx
import { createActions } from 'koota'
import { useActions } from 'koota/react'

const playerActions = createActions((world) => ({
  spawnPlayer: () => world.spawn(IsPlayer),
  destroyAllPlayers: () => {
    for (const player of world.query(IsPlayer)) player.destroy()
  },
}))

function PlayerControls() {
  const { spawnPlayer, destroyAllPlayers } = useActions(playerActions)

  return (
    <>
      <button onClick={spawnPlayer}>Spawn player</button>
      <button onClick={destroyAllPlayers}>Destroy all players</button>
    </>
  )
}
```
