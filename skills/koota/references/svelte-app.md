# Svelte app patterns

How a Koota app with a Svelte 5 view is usually put together. The bindings themselves are documented in `node_modules/koota/docs/frameworks/svelte.md`.

## Binding rules

- The bindings need Svelte 5.
- Call `provideWorld(world)` during component initialization in a parent. A binding with no world above it throws.
- Every binding returns an object. Read its `current` property in both script and markup. Copying `current` into a variable loses reactivity.
- The target is always a getter, `useTrait(() => entity, Position)`. Query parameters and relation pairs that depend on reactive state go in a getter too, `useQuery(() => [Position, ChildOf(parent)])`.
- Do not keep an entity in `$state`, since it can be destroyed outside Svelte. Get it from `useQuery`, `useQueryFirst` or a prop.
- `useTrait` gives `undefined` while the trait is absent, and always for a tag. Observe a tag with `useTag` or `useHas`.
- `useQuery` gives a plain array sorted by id. `world.query` returns a live view with no order.

## App and startup

The root component provides the world, then composes renderers with two components that render nothing: one runs the frame loop and one spawns the starting entities.

```svelte
<!-- App.svelte -->
<script lang="ts">
  import { provideWorld } from 'koota/svelte'
  import { world } from './core/world'

  // Call during component initialization, before any binding below it
  provideWorld(world)
</script>

<PlayerRenderer />
<EnemyRenderer />
<Frameloop />
<Startup />
```

```svelte
<!-- Startup.svelte -->
<script lang="ts">
  import { useActions } from 'koota/svelte'
  import { actions } from './core/actions'

  const { spawnPlayer } = useActions(actions)

  $effect(() => {
    const player = spawnPlayer()
    // Spawn in an effect and destroy in its cleanup
    return () => {
      if (player.isAlive()) player.destroy()
    }
  })
</script>
```

## Frame loop and time

The component owns the frame loop. Add `Time` to the world during setup. The simulation schedule updates it first, then the frontend syncs the view. With Koota's Vite plugin, edits to either schedule take effect on the next frame.

```ts
// core/systems.ts
import { system, trait } from 'koota'

export const Time = trait({ last: 0, delta: 0 })

export const updateTime = system((world, now: number) => {
  const time = world.get(Time)!
  // Seconds, capped so a background tab does not produce one huge step
  const delta = Math.min((now - time.last) / 1000, 0.1)
  world.set(Time, { last: now, delta })
})
```

```ts
// core/schedule.ts
import { system } from 'koota'
import { updateMovement, updateTime } from './systems'

export const runSchedule = system((world, now: number) => {
  updateTime(world, now)
  updateMovement(world)
})
```

```ts
// schedule.ts
import { system } from 'koota'
import { runSchedule } from './core/schedule'
import { syncToDOM } from './systems'

export const renderFrame = system((world, now: number) => {
  runSchedule(world, now)
  syncToDOM(world)
})
```

```svelte
<!-- Frameloop.svelte -->
<script lang="ts">
  import { useWorld } from 'koota/svelte'
  import { renderFrame } from './schedule'

  const world = useWorld()

  $effect(() => {
    let frame = requestAnimationFrame(function loop(now) {
      renderFrame(world, now)
      frame = requestAnimationFrame(loop)
    })

    return () => cancelAnimationFrame(frame)
  })
</script>
```

## Renderer and view

A renderer queries entities and maps each to a view. A view renders one entity it receives as a prop.

```svelte
<!-- EnemyRenderer.svelte -->
<script lang="ts">
  import { useQuery } from 'koota/svelte'

  const enemies = useQuery(IsEnemy, Position) // current updates when membership changes
</script>

{#each enemies.current as entity (entity)}
  <EnemyView {entity} />
{/each}
```

```svelte
<!-- EnemyView.svelte -->
<script lang="ts">
  import { useTrait } from 'koota/svelte'

  let { entity }: { entity: Entity } = $props()
  // The target is a getter so the binding follows the prop
  const health = useTrait(() => entity, Health)
</script>

{#if health.current}
  <div class="enemy">{health.current.value}</div>
{/if}
```

Use `useTrait` for values that change now and then, such as health. Values that change every frame are synced instead.

## Syncing entities to the view

Traits own the data and the view element only displays it. Always capture the element in a `Ref` trait and have a system sync trait data into it. Do not update the markup for values that change every frame, and do not make the element's own state the source of truth.

```ts
export const Ref = trait(required<HTMLDivElement>())
```

```svelte
<!-- EnemyView.svelte -->
<script lang="ts">
  let { entity }: { entity: Entity } = $props()
  let div: HTMLDivElement

  // Runs once the element exists and again if the entity prop changes
  $effect(() => {
    if (!entity.isAlive()) return
    entity.add(Ref(div))

    return () => {
      // The entity may be destroyed before its view unmounts
      if (entity.isAlive()) entity.remove(Ref)
    }
  })
</script>

<div bind:this={div} class="enemy"></div>
```

```ts
export const syncToDOM = system((world) => {
  // Ref is only read as well, the write goes to the element it holds
  world.query(R(Position, Ref)).each((position, ref) => {
    ref.style.transform = `translate(${position.x}px, ${position.y}px)`
  })
})
```

Svelte decides when an element is attached. Systems never add or remove `Ref`.

## Three.js

Three.js uses the same pattern. Capture the object in an effect as above, keep the transform in number traits and sync it into the object.

```ts
export const Position = trait({ x: 0, y: 0, z: 0 })
export const Rotation = trait({ x: 0, y: 0, z: 0 })
export const Ref = trait(required<THREE.Object3D>())

export const syncToThree = system((world) => {
  world.query(R(Position, Rotation, Ref)).each((position, rotation, ref) => {
    ref.position.set(position.x, position.y, position.z)
    ref.rotation.set(rotation.x, rotation.y, rotation.z)
  })
})
```

When another library moves the object itself, such as controls or physics, skip the transform traits and have systems work on the `Ref` directly.

```ts
export const updateMovement = system((world) => {
  world.query(R(Ref, Velocity)).each((ref, velocity) => {
    ref.position.x += velocity.x
  })
})
```

Either way the object is only reached through `Ref`. Do not store Three's own vectors in a separate trait.

## Input

Event handlers record input in traits and systems act on it. Handlers do not run game logic.

- Input you would listen for on `window` goes on the world: `world.set(Pointer, { x, y })`.
- Input scoped to an element goes on an entity for that element, found by a tag such as `IsCanvas`.
- A gesture is a trait added on pointer down and removed on pointer up, such as `Dragging`. A system queries it each frame.
- When using pointer capture, also remove the trait on `lostpointercapture`.
