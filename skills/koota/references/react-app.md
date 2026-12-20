# React app patterns

How a Koota app with a React view is usually put together. The hooks themselves are documented in `node_modules/koota/docs/frameworks/react.md`.

## Hook rules

- Hooks need a `<WorldProvider world={world}>` above them.
- Do not keep an entity in `useState` or `useRef`, since it can be destroyed outside React. Get it from `useQuery`, `useQueryFirst` or a prop.
- `useTrait` returns `undefined` while the trait is absent, and always for a tag. Observe a tag with `useTag` or `useHas`.
- `useQuery` returns a plain array sorted by id. `world.query` returns a live view with no order.

## App and startup

The app component composes renderers with two components that render nothing: one runs the frame loop and one spawns the starting entities.

```tsx
export function App() {
  return (
    <>
      <PlayerRenderer />
      <EnemyRenderer />
      <Frameloop />
      <Startup />
    </>
  )
}

function Startup() {
  const { spawnPlayer } = useActions(actions)

  useEffect(() => {
    const player = spawnPlayer()
    // Spawn in an effect and destroy in its cleanup
    return () => {
      if (player.isAlive()) player.destroy()
    }
  }, [spawnPlayer])

  return null
}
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

```tsx
import { renderFrame } from './schedule'

function Frameloop() {
  const world = useWorld()

  useEffect(() => {
    let frame = requestAnimationFrame(function loop(now) {
      renderFrame(world, now)
      frame = requestAnimationFrame(loop)
    })

    return () => cancelAnimationFrame(frame)
  }, [world])

  return null
}
```

## Renderer and view

A renderer queries entities and maps each to a view. A view renders one entity it receives as a prop.

```tsx
export function EnemyRenderer() {
  const enemies = useQuery(IsEnemy, Position) // Rerenders when membership changes
  return enemies.map((entity) => <EnemyView key={entity} entity={entity} />)
}

function EnemyView({ entity }: { entity: Entity }) {
  const health = useTrait(entity, Health) // Rerenders on change
  if (!health) return null
  return <div className="enemy">{health.value}</div>
}
```

Use `useTrait` for values that change now and then, such as health. Values that change every frame are synced instead.

## Syncing entities to the view

Traits own the data and the view element only displays it. Always capture the element in a `Ref` trait and have a system sync trait data into it. Do not rerender for values that change every frame, and do not make the element's own state the source of truth.

```tsx
export const Ref = trait(required<HTMLDivElement>())

function EnemyView({ entity }: { entity: Entity }) {
  const handleInit = useCallback(
    (div: HTMLDivElement | null) => {
      if (!div || !entity.isAlive()) return
      entity.add(Ref(div))
      return () => {
        // The entity may be destroyed before its view unmounts
        if (entity.isAlive()) entity.remove(Ref)
      }
    },
    [entity]
  )

  return <div ref={handleInit} className="enemy" />
}
```

```ts
export const syncToDOM = system((world) => {
  // Ref is only read as well, the write goes to the element it holds
  world.query(R(Position, Ref)).each((position, ref) => {
    ref.style.transform = `translate(${position.x}px, ${position.y}px)`
  })
})
```

React decides when an element is attached. Systems never add or remove `Ref`.

## Three.js

React Three Fiber uses the same pattern. Capture the object with `<group ref={handleInit}>`, keep the transform in number traits and sync it into the object.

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
- When using pointer capture, also remove the trait on `lostpointercapture`, and only when `event.buttons === 0`, since React can fire it during a rerender.
