[![Discord Shield](https://img.shields.io/discord/740090768164651008?style=flat&colorA=000000&colorB=000000&label=&logo=discord&logoColor=ffffff)](https://discord.gg/poimandres)

<img src="docs/logo.svg" alt="Koota" width="100%" />

Koota is an ECS optimized for real-time apps, games, and XR experiences. Use as much or as little as you need.

```bash
npm i koota
```

The official AI agent skill can be installed from this repo. [Read more about skills here](https://agentskills.io/home).

```bash
npx skills add pmndrs/koota
```

> 👉 **Don't like globals?**<br>
> Koota adds entity methods to `Number.prototype` and keeps a shared table of worlds so those methods can find them. If that does not suit your project, use [isolated worlds](#isolated-worlds).

### First, define traits

Traits are the building blocks of your state. They represent slices of data with specific meanings.

```js
import { trait } from 'koota'

// Basic trait with default values
const Position = trait({ x: 0, y: 0 })
const Velocity = trait({ x: 0, y: 0 })

// Trait with a callback for initial value
const Mesh = trait(() => new THREE.Mesh())

// Tag trait (no data)
const IsActive = trait()
```

### Spawn entities

Entities are spawned in a world. By adding traits to an entity they gain content.

```js
import { createWorld } from 'koota'

const world = createWorld()

const player = world.spawn(Position, Velocity)
// Initial values can be passed in to the trait by using it as a function
const goblin = world.spawn(Position({ x: 10, y: 10 }), Velocity, Mesh)
```

### Query and update data

`world.query(...)` returns a live [query view](#query-views) of matching entities. [Walk the view](#walking-a-query) with `each` to update their data. Koota detects writes to traits observed by `onChange`, `Changed` or `Where`.

```js
// each passes one argument per data trait in query order
// Writes land in the stores directly. Run this in a loop
world.query(Position, Velocity).each((position, velocity) => {
  position.x += velocity.x * delta
  position.y += velocity.y * delta
})

// Reads go through each as well
const data = []
world.query(Position, Velocity).each((position, velocity) => {
  data.push({ x: position.x, y: position.y })
})
```

### Use in your favorite reactive components

Traits can be used reactively inside of React or Svelte components.

<details open>
<summary>React</summary>

```js
import { WorldProvider, useQuery, useTrait } from 'koota/react'

// Wrap your app in WorldProvider
createRoot(document.getElementById('root')!).render(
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
    return (
        <div style={{ position: 'absolute', left: position?.x ?? 0, top: position?.y ?? 0 }}>
          🚀
        </div>
    )
}
```

See the [React API](docs/frameworks/react.md) for all hooks and components.

</details>

<details>
<summary>Svelte</summary>

```svelte
<script>
  import { trait } from 'koota'
  import { provideWorld, useQuery, useTrait } from 'koota/svelte'

  const Position = trait({ x: 0, y: 0 })
  const Velocity = trait({ x: 0, y: 0 })

  let { entity } = $props()

  // Reactively update whenever the query updates with new entities
  const rockets = useQuery(() => [Position, Velocity])

  // Observes this entity's position trait and reactively updates when it changes
  const position = useTrait(() => entity, Position)
</script>

{#each rockets.current as entity (entity)}
  <RocketView {entity} />
{/each}
```

See the [Svelte API](docs/frameworks/svelte.md) for all bindings.

</details>

### Mutate world with actions

Use actions to update the world from React or Svelte effects and event handlers.

Keep persistent state in traits. Hot updates rerun the `createActions` initializer, so use its closure only for values you can recreate, like query views and scratch buffers.

<details open>
<summary>React</summary>

```js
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

Or access world directly and use it.

```js
const world = useWorld()

useEffect(() => {
  const entity = world.spawn(Velocity, Position)
  return () => entity.destroy()
}, [world])
```

</details>

<details>
<summary>Svelte</summary>

```svelte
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

Or access world directly and use it.

```svelte
<script>
  import { useWorld } from 'koota/svelte'

  const world = useWorld()

  $effect(() => {
    const entity = world.spawn(Velocity, Position)
    return () => entity.destroy()
  })
</script>
```

</details>

## Advanced

### Finite state machines

A finite state machine groups ordinary traits into mutually exclusive states and declares the transitions between them. States are traits and can have data.

```ts
import { machine, trait } from 'koota'

const Pending = trait()
const Loading = trait({ progress: 0 })
const Loaded = trait()
const AssetMachine = machine({
  states: { Pending, Loading, Loaded },
  initial: Pending,
  transitions: {
    Pending: [Loading],
    Loading: [Pending, Loaded],
    Loaded: [Pending],
  },
})
```

Spawn with the machine to enter its initial state. Use `enter` to transition between states and `current` to read the current state.

```ts
const entity = world.spawn(AssetMachine) // Starts in Pending
AssetMachine.enter(entity, Loading({ progress: 0 })) // Transitions to Loading
AssetMachine.current(entity) === Loading // true
world.query(Loading) // All assets currently loading
AssetMachine.enter(entity, Loaded) // Transitions to Loaded

entity.add(Pending) // Transitions to Pending
entity.remove(AssetMachine) // Clears this entity's asset loading state
```

Subscribe to each transition with `world.onTransition`, for every entity or for one.

```ts
world.onTransition(AssetMachine, (entity, from, to) => {
  console.log('Asset loading state changed', entity, from, to)
})
world.onTransition(entity, AssetMachine, (entity, from, to) => {})
```

- Removing the current state trait throws. Remove the machine itself to leave it. Removing an absent state is a no-op.
- `enter`, `add` and `upsert` enforce the transition table. Illegal transitions throw with assertions enabled and otherwise do nothing. Adding the current state is a no-op, and upserting it only updates its data.
- To enable re-entry with a transition table, include the state in its own list, such as `Loading: [Loading, Loaded]`. Re-entering with `enter` replaces its data with supplied values and defaults.
- Declare the machine before any state is registered in a world, including through queries or subscriptions. Defining it alongside its states helps preserve that order.

### Relations

Koota supports relations between entities using the `relation` function. Relations allow you to build graphs by creating connections between entities with efficient queries.

```js
const ChildOf = relation()

const parent = world.spawn()
const child = world.spawn(ChildOf(parent))

const entity = world.queryFirst(ChildOf(parent)) // Returns child
```

A relation is typically owned by the entity that needs to express it. The **source** is the entity that has the relation added, and the **target** is the entity it points to.

```mermaid
flowchart BT
    subgraph Parent
    end
    subgraph childA["Child"]
        COA["ChildOf(Parent)"]
    end
    subgraph childB["Child"]
        COB["ChildOf(Parent)"]
    end
    COA --> Parent
    COB --> Parent
```

In `child.add(ChildOf(parent))`, child is the source and parent is the target. This design means the parent doesn't need to know about its children, instead children care about their parent, optimzing batch queries.

#### With data

Relations can contain data like any trait.

```js
const Contains = relation({ store: { amount: 0 } })

const inventory = world.spawn()
const gold = world.spawn()

// Pass initial data when adding
inventory.add(Contains(gold, { amount: 10 }))

// Update data with set
inventory.set(Contains(gold), { amount: 20 })

// Set the data if the pair exists, or add the pair with it
inventory.upsert(Contains(gold), { amount: 20 })

// Read data with get
const data = inventory.get(Contains(gold)) // { amount: 20 }
```

The values passed with a pair are typed by the store. A store field can be [required](#required-fields), and the pair must then carry it when it is added. Reads and queries still name the pair without values.

```ts
const Holds = relation({ store: { item: required<Item>(), count: 1 } })

holder.add(Holds(target, { item })) // count defaults to 1
holder.has(Holds(target)) // true

// ❌ Type error
holder.add(Holds(target))
```

Wrap the store schema in brackets to give each pair a [table as its record](#tables-as-records). The table starts empty.

```js
const Path = relation({ store: [{ point: f32([0, 0]), cost: f32(0) }] })

walker.add(Path(goal))
walker.get(Path(goal)).resize(20)
```

A relation without a store has no record, so `get` returns `undefined` for its pairs. Check for a pair with `has`.

#### Auto destroy

Relations can automatically destroy related entities when their counterpart is destroyed using the `autoDestroy` option.

**Destroy orphans.** When a target is destroyed, destroy all sources pointing to it. This is commonly used for hierarchies when you want to clean up any detached graphs. It can be enabled with the `'orphan'` or `'source'` option.

```js
const ChildOf = relation({ autoDestroy: 'orphan' }) // Or 'source'

const parent = world.spawn()
const child = world.spawn(ChildOf(parent))
const grandchild = world.spawn(ChildOf(child))

parent.destroy()

world.has(child) // False, the child and grandchild are destroyed too
```

A source is always destroyed before its target, so a child's `onRemove` hook can still read its parent. Siblings are destroyed newest first, and each is followed by its own children.

**Destroy targets.** When a source is destroyed, destroy all its targets. The source is destroyed first, then what it targets.

```js
const Contains = relation({ autoDestroy: 'target' })

const container = world.spawn()
const itemA = world.spawn()
const itemB = world.spawn()

container.add(Contains(itemA), Contains(itemB))
container.destroy()

world.has(itemA) // False, items are destroyed with container
```

#### Exclusive relations

Exclusive relations ensure each entity can only have one target.

```js
const Targeting = relation({ exclusive: true })

const hero = world.spawn()
const rat = world.spawn()
const goblin = world.spawn()

hero.add(Targeting(rat))
hero.add(Targeting(goblin))

hero.has(Targeting(rat)) // False
hero.has(Targeting(goblin)) // True
```

#### Ordered relations

Ordered relations keep related entities in an explicit order. Add the ordered trait to the target entity.

```mermaid
flowchart BT
    subgraph Parent
        OC["OrderedChildren → [Child B, Child A]"]
    end
    subgraph childA["Child A"]
        COA["ChildOf(Parent)"]
    end
    subgraph childB["Child B"]
        COB["ChildOf(Parent)"]
    end
    COA --> Parent
    COB --> Parent
```

```js
import { Index, ordered, relation, trait } from 'koota'

const Position = trait({ x: 0 })
const ChildOf = relation()
const OrderedChildren = ordered(ChildOf)

const parent = world.spawn(OrderedChildren)
const childA = world.spawn(Position)
const childB = world.spawn(Position)
const children = parent.get(OrderedChildren)

children.add(childA) // Adds ChildOf(parent)
childB.add(ChildOf(parent)) // Appends childB
children.moveTo(childB, 0) // Order: childB, childA
```

The view and relation stay in sync. Adding the same child twice has no effect. Edits notify the parent's ordered trait.

Iterate and update traits in child order. Each child must have the traits passed to `select`.

```js
children.at(0) // childB
const ids = children.map((child) => child.id())

children.select(Position, Index).each((position, index) => {
  position.x = index * 100
})
```

Edit membership and order through the view:

```js
children.insert(childA, 0) // Moves an existing child to index 0
children.sort((a, b) => a.get(Position).x - b.get(Position).x)
children.reverse()
children.remove(childA) // Removes ChildOf(parent)
children.clear() // Removes all ChildOf(parent) pairs
```

Adding the ordered trait collects existing children. Removing it leaves their relations intact. Each walk keeps the sequence it started with.

Inside a walk, hook or `world.defer`, all view edits apply in call order when the scope ends, including `moveTo`, `sort` and `reverse`. Membership is checked when an edit applies. `remove(child)` returns whether the child is present at call time, but still queues the removal when it returns false, so a queued `add(child)` followed by `remove(child)` leaves the child absent. Edits to a view detached before they apply are dropped.

Ordering work happens when children are added, removed, or reordered. For order derived from trait values, use a [sorted query](docs/query/introduction.md#ordered-views).

#### Querying relations

Relations can be queried with specific targets and wildcard targets using `*`. A query always names one of them, also inside a modifier such as `Not`.

```js
const gold = world.spawn()
const silver = world.spawn()
const inventory = world.spawn(Contains(gold), Contains(silver))

const targets = inventory.targetsFor(Contains) // Returns [gold, silver]

const chest = world.spawn(Contains(gold))

const containsSilver = world.query(Contains(silver)) // Returns [inventory]
const containsAnything = world.query(Contains('*')) // Returns [inventory, chest]
```

`each` passes targets discovered by `Relation('*')` and `Relation(query)` in query order. Use `Self` for the source entity. Exclusive relations pass an `Entity`. Non-exclusive relations pass a read only array of the matching targets. Concrete `Relation(entity)` pairs only filter and contribute no callback argument.

```js
import { Self } from 'koota'

world.query(Targeting('*'), Self).each((target, entity) => {
  entity.remove(Targeting(target))
})

world.query(Contains('*'), Self).each((contents, inventory) => {
  for (const item of contents) {
    inventory.remove(Contains(item))
  }
})
```

Use `select` to skip reading targets. See [relation targets in each](docs/query/introduction.md#relation-targets-in-each) for more examples.

#### Relation filters

A query nested in a relation can be used to filter target entities instead of naming one specific target. Use them when you want to ask for relations pointing at "any player", "any active parent", or "any rare item".

```js
const IsRare = trait()

silver.add(IsRare)

const containsRareItems = world.query(Contains(IsRare))
const equippedOnAngryGoblin = world.query(EquippedOn(Goblin, IsAngry))
```

#### Removing relations

A relation targets a specific entity, so we need to likewise remove relations with specific entities.

```js
// Add a specific relation
player.add(Likes(apple))
player.add(Likes(banana))

// Remove that same relation
player.remove(Likes(apple))

player.has(Likes(apple)) // false
player.has(Likes(banana)) // true
```

However, a wildcard can be used to remove all relations of a kind — for all targets — from an entity.

```js
player.add(Likes(apple))
player.add(Likes(banana))

// Remove all Likes relations
player.remove(Likes('*'))

player.has(Likes(apple)) // false
player.has(Likes(banana)) // false
```

#### Tracking relation changes

Relations work with tracking modifiers to detect when entities gain or update relations. Use a relation store to track data writes. To react to a relation being removed, subscribe to its [events](#relation-events).

```js
import { createAdded, createChanged } from 'koota'

const Added = createAdded()
const Changed = createChanged()

const ChildOf = relation({ store: { priority: 0 } })

// Track when any entity adds the ChildOf relation
const newChildren = world.query(Added(ChildOf('*')))

// Track relation additions and data writes
const updated = world.query(Changed(ChildOf('*')))
```

Pass a target in place of the wildcard to track one pair. `Added(ChildOf(parent))` reports the entities that gained that pair. `Changed(ChildOf(parent))` reports the entities whose pair was added or had its store data written.

```js
const parent = world.spawn()

// Track one pair
const newChildren = world.query(Added(ChildOf(parent)))
const updatedChildren = world.query(Changed(ChildOf(parent)))

// Track pairs by the target's traits
const newPlayerChildren = world.query(Added(ChildOf(IsPlayer)))
```

> 👉 **Note**<br>
> `Changed(ChildOf('*')), ChildOf(parent)` is a different query. It tracks a change to any `ChildOf` pair of an entity and then filters by the entities that have `parent` as a target.

#### Relation events

Relations emit events per **pair**. This makes it easy to know exactly which target was involved.

- `onAdd(Relation, (entity, target) => {})` triggers when `entity.add(Relation(target))` is called.
- `onRemove(Relation, (entity, target) => {})` triggers when `entity.remove(Relation(target))` is called, or when the entity or its target is destroyed.
- `onChange(Relation, (entity, target) => {})` triggers when a pair is added or its store data is written. Pair additions also fire for relations without a store.

```js
const ChildOf = relation({ store: { priority: 0 } })

const unsubAdd = world.onAdd(ChildOf, (entity, target) => {})
const unsubRemove = world.onRemove(ChildOf, (entity, target) => {})
const unsubChange = world.onChange(ChildOf, (entity, target) => {})

const parent = world.spawn()
const child = world.spawn()

child.add(ChildOf(parent)) // onAdd(child, parent), onChange(child, parent)
child.set(ChildOf(parent), { priority: 1 }) // onChange(child, parent)
child.remove(ChildOf(parent)) // onRemove(child, parent)
```

Hooks also accept **relation pairs** for target-specific filtering. `ChildOf(parent)` only fires for that specific target, while `ChildOf('*')` fires for any target (equivalent to passing the relation itself).

```js
// Only fires when a ChildOf relation to this specific parent is added
world.onAdd(ChildOf(parent), (entity, target) => {})

// Fires for any ChildOf addition, the same as passing the ChildOf trait
world.onAdd(ChildOf('*'), (entity, target) => {})
```

### Identifiers

`identifier()` defines a namespace for scalar keys, such as names or network ids. Within each world, an entity has at most one key per namespace. Keys are exclusive by default, so each key has at most one owner. Keys are strings by default, or finite numbers with `identifier<number>()`.

```ts
import { identifier } from 'koota'

const Name = identifier()
const WireId = identifier<number>()

const player = world.spawn(Name('kris'), WireId(123), Position)
world.lookup(Name('kris')) // player, or undefined if absent
player.targetFor(Name) // 'kris'
player.has(WireId(123)) // true

player.add(WireId(456)) // Replaces the key
world.lookup(WireId(123)) // undefined
world.lookup(WireId(456)) // player

world.query(Name('kris'), Position) // Filter by key
world.query(Name, Position) // All entities with a Name and Position
```

Taken keys are refused and throw `[IDENTIFIER_TAKEN]` with assertions enabled. Look up first to find or create:

```ts
const player = world.lookup(Name('kris')) ?? world.spawn(Name('kris'), Position)
```

This holds inside a walk, hook or `world.defer` too. A [deferred](#deferred-structural-changes) `spawn` or `add` takes its exclusive keys at the call, so a later `lookup` in the same scope returns that entity.

For values that multiple entities can share, such as user-entered names, set `exclusive: false`:

```ts
const DisplayName = identifier({ exclusive: false })
const first = world.spawn(DisplayName('kris'), Position)
const second = world.spawn(DisplayName('kris'), Position)

world.lookupAll(DisplayName('kris')) // [first, second]
world.query(DisplayName('kris'), Position) // Both entities
second.add(DisplayName('sam')) // Replaces only second's name
world.lookupAll(DisplayName('kris')) // [first]
```

`lookupAll` returns a snapshot array, or `[]` if there are no matches. `lookup` returns one current owner, or `undefined`. Both include excluded entities, while queries follow the normal exclusion rules. Each entity still has only one key per namespace.

Removing the identifier or destroying the entity frees its key. See [identifiers](docs/advanced/identifiers.md) for events, tracking and React hooks.

#### Scoped identifiers

Pass an exclusive relation as `scope` to make keys unique per parent instead of per world. A scoped lookup can be done using a path with one key per level, or starting from a known parent entity.

```ts
// The scoped relation must have exclusive set to true
const ChildOf = relation({ exclusive: true, autoDestroy: 'orphan' })
const Name = identifier({ scope: ChildOf })

const robot = world.spawn(Name('robot'))
const arm = world.spawn(Name('arm'), ChildOf(robot))
const motor = world.spawn(Name('motor'), ChildOf(arm))

world.lookup(Name('robot'), Name('arm'), Name('motor')) // motor
world.lookup(arm, Name('motor')) // motor
world.lookup(Name('motor')) // undefined, only the root scope is searched
world.query(Name('motor'), ChildOf(arm)) // Local names query across scopes, filter by parent
```

Scoping changes nothing about the relation. Reparenting moves names with the entity and refuses sibling collisions. Destroying a parent follows the relation's `autoDestroy`, so the subtree is destroyed here, while without it children move to the root scope. See [scoped identifiers](docs/advanced/identifiers.md#scoped-identifiers) for path queries and collision rules.

### Query modifiers

Modifiers are used to filter query results enabling powerful patterns. All modifiers can be mixed together.

#### Not

The `Not` modifier excludes entities that have specific traits from the query results.

```js
import { Not } from 'koota'

const staticEntities = world.query(Position, Not(Velocity))
```

`Not` also accepts relation pairs. The wildcard `'*'` excludes entities with any target, while a target excludes only the entities that hold that pair.

```js
// Entities with no parent at all
const roots = world.query(Not(ChildOf('*')))

// Everything that is not a child of the player, including entities with another parent
const others = world.query(Position, Not(ChildOf(player)))

// Pairs with a target query work too
const safe = world.query(Position, Not(ChildOf(IsHostile)))
```

#### Or

An entity must match every query parameter. Each `Or` requires at least one of its alternatives.

```js
import { Or } from 'koota'

const movingOrVisible = world.query(Or(Velocity, Renderable))

// Active players or bots that are walking or running
const movingActors = world.query(IsActive, Or(IsPlayer, IsBot), Or(IsWalking, IsRunning))
```

A nested `Or(A, Or(B, C))` matches any of the three traits, just like `Or(A, B, C)`. An `Added` or `Changed` branch still requires all its inputs. For example, `Or(Changed(Position, Velocity), IsVisible)` matches an entity if it is visible or if both its position and velocity changed.

Traits, relations and relation pairs can be mixed in one `Or`.

```js
// Children of either team, or any boss
const targets = world.query(Or(ChildOf(redTeam), ChildOf(blueTeam), IsBoss))
```

#### Where

The `Where` modifier filters entities by a trait's current value. Matches stay live as values are written.

```js
import { Self, Where } from 'koota'

// Define the predicate once and reuse it
const LowHealth = Where(Health, (health) => health.current < health.max * 0.25)

const unit = world.spawn(Position, Health({ current: 10, max: 100 }))
const warnings = world.query(Position, LowHealth)
warnings.length // 1

// Where filters the matches. Self passes only the matching entities.
world.query(Self, LowHealth).each((entity) => showWarning(entity))

// Writes through set, each or entity.changed update the matches
unit.set(Health, { current: 80 })
warnings.length // 0
```

`Where` works beside other parameters, inside `Or` and inside a relation filter.

```js
// Low health or shielded
const fragile = world.query(Or(LowHealth, IsShielded))

// Children of a parent with low health
const atRisk = world.query(ChildOf(LowHealth))
```

Each new predicate function registers a new query, so a predicate written inline in a system or component is not supported. See the [query modifier API](docs/advanced/query-modifiers.md#where) for the predicate rules.

#### Global

The `Global` modifier requires a [world trait](#world-traits) and hands `each` its value as one more argument.

```js
import { Global } from 'koota'

const Time = trait({ delta: 0, elapsed: 0 })
world.add(Time)

world.query(Position, Velocity, Global(Time)).each((position, velocity, time) => {
  position.x += velocity.x * time.delta
})
```

With no other terms, `each` visits the world once, however many entities there are.

```js
world.query(Global(Time)).each((time) => {
  time.elapsed += time.delta
})
```

The value is the world's own and can be written like any other trait in the walk. `Global` takes several traits. While the world lacks any of them, the walk visits nothing, so a tag works as a switch and adds no argument. `Not(Global(IsPaused))` walks only while the world lacks the tag. See the [query modifier API](docs/advanced/query-modifiers.md#global) for the details.

#### Read

The `Read` modifier hands `each` values it only reads. The walk does not check them for changes, which makes walks over observed traits faster.

```js
import { Read, R } from 'koota'

world.query(Position, Read(Velocity)).each((position, velocity) => {
  position.x += velocity.x
  // ❌ velocity.x = 0 is a type error and throws
})

// R is a shorthand for Read, and both take several terms
// Around Global, the world's value is read once before the first entity
world.query(Position, R(Velocity, Global(Time))).each((position, velocity, time) => {
  position.x += velocity.x * time.delta
})
```

`Read(Velocity)` matches the same entities as `Velocity`. See the [query modifier API](docs/advanced/query-modifiers.md#read) for the details.

#### Row and Archetype

Entities with the same table traits share an archetype. Select `Archetype` and `Row` to find an entity and its row in that group. Use them to index data you keep by row, such as a buffer filled from [`tables()`](#walking-tables).

```js
import { Row, Archetype } from 'koota'

const bodies = world.query(Position, Mass)

// Where each table starts in a buffer that tables() filled
for (const { archetype, offset } of bodies.tables()) starts[archetype.id] = offset

// Only the active bodies are walked, and each finds its place in the buffer
world.query(IsActive, Position, Mass, Archetype, Row).each((position, mass, archetype, row) => {
  position.x += forces[starts[archetype.id] + row] / mass.value
})

// The row of one entity
const row = bodies.select(Row).get(entity)
```

Both filter nothing and work in any query. A row is unique only within its table, so select `Archetype` beside it unless one table holds every entity of the query. See the [query modifier API](docs/advanced/query-modifiers.md#row-and-archetype) for the details.

### Tracking modifiers

Tracking modifiers report changes since their query last ran. `Added` and `Changed` start with current matches, and `Removed` starts empty.

#### Added

The `Added` modifier tracks all entities that have added the specified traits or relations since the last time the query was run. A new instance of the modifier must be created for tracking to be unique.

When multiple traits are passed to `Added` it uses logical `AND`. Only entities where **all** specified traits have been added will be returned.

```js
import { createAdded } from 'koota'

const Added = createAdded()

// Track entities that added the Position trait
const newPositions = world.query(Added(Position))

// Track entities that added a ChildOf relation
const newChildren = world.query(Added(ChildOf('*')))

// Track entities where BOTH Position AND Velocity were added
const fullyAdded = world.query(Added(Position, Velocity))

// Track entities where EITHER Position OR Velocity was added
const eitherAdded = world.query(Or(Added(Position), Added(Velocity)))

// After running the query, the Added modifier is reset
```

#### Changed

`Changed` tracks additions and writes to the specified traits or relation stores. Its first run includes all current matches. Create a separate modifier for each independent reader.

When multiple traits are passed to `Changed` it uses logical `AND`. Only entities where **all** specified traits have changed will be returned.

```js
import { createChanged } from 'koota'

const Changed = createChanged()
const entity = world.spawn(Position)

// First run includes existing Position traits
world.query(Changed(Position))

entity.set(Position, { x: 10 })
// Later runs include additions and writes
const movedEntities = world.query(Changed(Position))

// Track ChildOf additions and data writes
const updatedChildren = world.query(Changed(ChildOf('*')))

// Track entities where BOTH Position AND Velocity have changed
const fullyUpdated = world.query(Changed(Position, Velocity))

// Track entities where EITHER Position OR Velocity has changed
const eitherChanged = world.query(Or(Changed(Position), Changed(Velocity)))

// After running the query, the Changed modifier is reset
```

#### Removed

`Removed` tracks the living entities that have lost the specified traits since the last time the query was run and do not hold them now. The value is gone, so it reports the entity and hands the walk nothing. To read the value too, [copy it to another trait](#pulling-with-living-entities). Create a separate modifier for each independent reader.

When multiple traits are passed to `Removed` it uses logical `AND`. Only entities where **all** specified traits have been removed will be returned.

```js
import { createChanged, createRemoved } from 'koota'

const Changed = createChanged()
const Removed = createRemoved()

// Track entities that lost the IsHighlighted tag
const dimmed = world.query(Removed(IsHighlighted))

// Follow a tag in both directions to keep what is drawn in step with it
world.query(Mesh, Self, Or(Changed(IsHighlighted), Removed(IsHighlighted))).each((mesh, entity) => {
  mesh.setHighlighted(entity.has(IsHighlighted))
})

// Track entities where BOTH Position AND Velocity were removed
const stopped = world.query(Removed(Position, Velocity))

// After running the query, the Removed modifier is reset
```

> 👉 **Note**<br>
>
> - A destroyed entity reports nothing, even when it lost the trait before it was destroyed. To pull those removals, fill a queue from `onRemove`. See [Pulling with destroyed entities](#pulling-with-destroyed-entities).
> - A `Removed` query starts empty and reports the removals that follow its first run.
> - A trait that was added back before the query ran is not reported.
> - `Removed` takes plain traits. For a relation, an identifier or a machine, use `onRemove`.

### Query lifecycle

Entities enter a query when they start matching and exit when they stop matching. Use `world.onEnter` and `world.onExit` with a query or an array of query parameters. Both return unsubscribe functions and report future events without replaying existing matches.

Each `onEnter` listener runs at most once per entity for a single mutation. For example, spawning with both `Position` and `Active` triggers one entry for `[Changed(Position), Active]` in either order. While the entity stays active, each separate write to `Position` triggers another entry.

```js
const moving = createQuery(Position, Velocity)
const stopEnter = world.onEnter(moving, (entity) => startMoving(entity))
const stopExit = world.onExit(moving, (entity) => stopMoving(entity))

world.onEnter([Renderable, Not(Hidden)], (entity) => mount(entity))
world.onExit([Renderable, Not(Hidden)], (entity) => unmount(entity))

stopEnter()
stopExit()
```

Adding `Hidden` causes an exit, and removing it causes an entry. The same lifecycle applies to ordinary traits, relations and identifiers. See [query lifecycle](docs/query/introduction.md#query-lifecycle) for details.

### Add, remove and change events

Koota allows you to subscribe to add, remove, and change events for specific traits.

- `onAdd` triggers when `entity.add()` is called after the initial value has been set on the trait.
- `onRemove` triggers when `entity.remove()` is called or the entity is destroyed, but before any data has been removed.
- `onChange` triggers after a trait is added (including spawn), written with `entity.set()` or `entity.upsert()`, or flagged with `entity.changed()`. It also reports writes detected by `.each()`.

Subscriptions only report future events. `Changed` queries also include current matches on their first run.

```js
// Subscribe to Position changes
const unsub = world.onChange(Position, (entity) => {
  console.log(`Entity ${entity} changed position`)
})

// Subscribe to Position additions
const unsub = world.onAdd(Position, (entity) => {
  console.log(`Entity ${entity} added position`)
})

// Subscribe to Position removals
const unsub = world.onRemove(Position, (entity) => {
  console.log(`Entity ${entity} removed position`)
})

// Trigger events
const entity = world.spawn(Position)
entity.set(Position, { x: 10, y: 20 })
entity.remove(Position)
```

> 👉 **Note**<br>
>
> - Every `onRemove` runs before anything is removed. When `entity.remove(A, B)` or `entity.destroy()` takes several traits, each hook can still read all of them.
> - To key outside data by entity, such as a slot in a render buffer, store the key in a trait and free it in `onRemove`. An entity id is reused as soon as its entity is destroyed.

Hooks run inside the operation that reached them. Structural changes a hook makes, such as removing another relation from an `onRemove` callback, are deferred and apply in call order once that operation completes, so a hook always sees the operation it observes in a consistent state. Data writes with `set` are immediate, and the query events they cause are delivered once that operation completes.

```js
// Removing Link(a) runs the hook, which queues the removal of Link(b).
// Link(b) leaves after Link(a) has fully left, and the hook runs again for it.
world.onRemove(Link, (entity, target) => {
  if (target === a) entity.remove(Link(b))
})
```

Wrap a subscription callback with `world.whenSettled` to read the result after pending structural changes finish. Reuse the same callback across subscriptions to run it once for the pending events. It receives no event arguments and runs synchronously before the outer operation returns.

```js
const refresh = world.whenSettled(() => renderParent(child.targetFor(ChildOf)))
child.onAdd(ChildOf, refresh)
child.onRemove(ChildOf, refresh)
```

> [!NOTE]
> Outside of any walk, hook or `world.defer` the callback runs immediately. Unsubscribing does not cancel a call that is waiting. Use it with the hooks of the world that made it.

When subscribing to relations, callbacks receive `(entity, target)` so you know which relation pair changed. Relation `onChange` events report pair additions and writes to relation store data.

```js
const Likes = relation()

const unsub = world.onAdd(Likes, (entity, target) => {
  console.log(`Entity ${entity} likes ${target}`)
})
```

### Per-entity events

The same hooks exist on entities and subscribe to only that entity's events.

```js
const entity = world.spawn(Position)

const unsub = entity.onChange(Position, (entity) => {
  console.log(`Position changed to ${entity.get(Position).x}`)
})

entity.onAdd(Position, (entity) => {})
entity.onRemove(Position, (entity) => {})
```

### World traits

For global data like time, these can be traits added to the world. **World traits do not appear in query results.** Use [`Global`](#global) to read one inside a query walk.

```js
const Time = trait({ delta: 0, current: 0 })
world.add(Time)

const time = world.get(Time)
world.set(Time, { current: performance.now() })
```

### Reading removed data

A removed trait's value is gone once the removal completes, and a destroyed entity keeps nothing. `onRemove` runs before that, for both `entity.remove()` and `entity.destroy()`, so it is where the value is read one last time.

```js
// Clean up as it happens
world.onRemove(Mesh, (entity) => {
  scene.remove(entity.get(Mesh))
})
```

A hook pushes each removal to you as it happens. To pull removals from a system instead, keep the data yourself from the hook. Where to keep it depends on whether the entity lives on.

#### Pulling with living entities

Copy the data to another trait of the entity, then read it beside a [`Removed`](#removed) query.

```js
const LastPosition = trait({ x: 0, y: 0 })

// The hook copies the value as the trait leaves
world.onRemove(Position, (entity) => {
  entity.upsert(LastPosition, entity.get(Position))
})

// A system reads the copy of each entity that lost its Position
function leaveTrails(world) {
  world.query(LastPosition, Removed(Position)).each((last) => {
    leaveTrail(last.x, last.y)
  })
}
```

#### Pulling with destroyed entities

A destroyed entity takes all of its traits with it, the copy included, and no query reports it, `Removed` included. Put the data in a queue on the world instead.

```js
const MeshQueue = trait(() => [])

// The world holds the queue, and the hook fills it
world.add(MeshQueue)
world.onRemove(Mesh, (entity) => {
  world.get(MeshQueue).push(entity.get(Mesh))
})

// A system reads the queue and empties it
function disposeMeshes(world) {
  const queue = world.get(MeshQueue)
  for (const mesh of queue) mesh.dispose()
  queue.length = 0
}
```

> 👉 **Note**<br>
> The queue also gets the data of a trait removed from a living entity, so it covers both cases. Queue the data and not the entity, which can be gone by the time the queue is read.

### Query views

`world.query(...)` returns a cached, live `QueryView`. You can reuse it across frames as entities start or stop matching. Entities with the same table traits form an **archetype**. A view can match several archetypes, and sparse traits can filter individual rows.

```js
const world = createWorld()
const moving = world.query(Position, Velocity)

const ball = world.spawn(Position, Velocity)
const paddle = world.spawn(Position, Velocity, IsActive) // Different archetype, same view

moving.length // 2
moving.has(paddle) // true

const kept = moving.toArray() // Copy the current entity handles
const ids = moving.map((entity) => entity.id()) // Build a new array in view order
```

A query promises no order. Use an [ordered query view](#ordered-query-views) or an [ordered relation](#ordered-relations) when order matters.

### Walking a query

Use `each` to read or update trait values. Arguments follow the order of the terms in `query` or `select`. Include `Self` where you want the current entity. A table walk that only needs trait values can skip reading the entity handles.

Include `Index` for the zero-based position in this walk. It counts across tables and follows the order of a sorted view or ordered relation. `Row` is the physical row within one table. Use `forEach((entity, index) => ...)` when you only need the entity and its position.

```js
import { Index, Self } from 'koota'

moving.each((position, velocity) => {
  // A cursor reads and writes the entity's row in place
  position.x += velocity.x
  position.y += velocity.y
})

const xCoordinates = new Float32Array(moving.length)
moving.select(Index, Position).each((index, position) => {
  xCoordinates[index] = position.x
})

moving.select(Self, Position).each((entity, position) => {
  if (position.y < 0) entity.destroy()
})

// Visit the same matches by entity
moving.forEach((entity, index) => draw(entity, index))
```

`Self` and `Index` only affect `each`. They leave query membership, the values returned by `get(entity)` and the columns returned by `tables()` unchanged.

Koota detects writes to observed traits in `each`. A cursor moves on with the walk, so call `entity.get(Position)` to keep a snapshot.

#### Walking tables

`query.tables()` returns one `{ table, archetype, offset, globals }` object per [whole table](docs/query/introduction.md#whole-tables) in storage order. The `table` has `columns`, `count` and `revision`, just like a [table used as a record](#tables-as-records). Destructure only the fields you need.

```js
// Several traits give a tuple of column groups in selection order
for (const { table } of world.query(Position, R(Velocity)).tables()) {
  const [position, velocity] = table.columns
  for (let row = 0; row < table.count; row++) position.x[row] += velocity.x[row]
}

// A tuple field is one array, with a row's values starting at the row times its length
const Position2D = trait({ xy: f32([0, 0]) })

// The offset counts the rows of earlier tables, so the tables pack back to back
for (const { table, offset } of world.query(R(Position2D)).tables()) {
  device.queue.writeBuffer(positionBuffer, offset * 8, table.columns.xy, 0, table.count * 2)
}
```

> 👉 **`each` or `tables()`**<br>
> Start with `each`. It works with every query, passes the selected values, detects writes to observed traits and holds structural changes until the walk ends.
>
> Reach for `tables()` when you need the columns themselves:
>
> - **A whole column at once**, such as an upload to a GPU buffer or a `fill`.
> - **A tight numeric loop over many entities**, where a loop over arrays is the fastest walk there is.
> - **Rows indexed freely**, such as visiting each pair of entities once, as [gravity in the N-body example](examples/n-body/src/bodies/systems.ts) does.
>
> The query has to match whole tables, so it cannot use traits declared sparse, `Where` or tracking modifiers. A sorted view hands out its tables in storage order. Column writes skip change detection. Tables are good until entities enter, leave or move, so wrap a loop that spawns, adds, removes or destroys in `world.defer`. A query's first call can [move rows](#specifying-storage).

#### Select traits on queries for updates

`select` chooses which traits `each` and `tables` expose without changing which entities match.

```js
// Match all three traits, but only fetch Mass
world
  .query(Position, Velocity, Mass)
  .select(Mass)
  .each((mass) => {
    mass.value += 1
  })

// Velocity still filters the query
for (const { table } of world.query(Position, Velocity).select(Position).tables()) {
  table.columns.x.fill(0, 0, table.count)
}
```

### Batch operations

Use `add`, `remove` or `destroyAll` to change every match in one call, or `destroy` to take a number of them.

```js
// Add missing traits. Enemies that already have Health keep their current value
world.query(IsEnemy).add(Health({ current: 50 }), IsHostile)

// Clear the flag on every burning entity
world.query(IsBurning).remove(IsBurning)

// Removal hooks and relation cascades still run
world.query(IsDead).destroyAll()

// Destroy 100 of the particles. Which ones is not promised
world.query(IsParticle).destroy(100)
```

Koota can move whole tables at once when traits use constant defaults and no listeners need individual events. Hooks run in view order. [Relation cascades](#auto-destroy) can destroy entities outside the view.

#### Deferred structural changes

Callback walks (`each`, `forEach` and `map`), hooks and `world.defer` queue structural changes until the outermost scope ends. Nested walks see the same rows and updates to existing data.

Commands run in call order. Each batch finds its matches when it runs. Changes queued by hooks follow the commands already waiting.

```js
const parent = world.defer(() => {
  const parent = world.spawn() // Reserves a handle
  world.spawn(Position({ x: 10 }), ChildOf(parent)) // Use it in a relation right away

  // Neither entity appears in queries or world.entities yet
  parent.isAlive() // false
  world.has(parent) // false

  // Use upsert to queue the write. set would run before Position exists
  parent.upsert(Position, { x: 5 })
  world.query(Position).add(Velocity) // Includes both new entities
  world.spawn(Position) // Too late for this batch
  return parent
})

parent.has(Velocity) // true
```

A `for...of` loop applies changes immediately on its own. Wrap it in `world.defer` to hold them until the loop ends.

```js
world.defer(() => {
  for (const entity of moving) {
    if (entity.has(IsDead)) entity.destroy()
  }
})
```

A hook callback wrapped with [`world.whenSettled`](#add-remove-and-change-events) runs once after the held changes have applied.

### Ordered query views

An ordered view supports the same operations as a query view. Use `sortBy` for ascending numeric keys. It reads each key once per refresh and tracks the key trait automatically.

```ts
const byX = (position: Readonly<{ x: number }>) => position.x
const sorted = world.query(Position).sortBy(Position, byX)
```

Use `sort` for a custom entity comparator.

```ts
const query = world.query(Position)
const sorted = query.sort(
  (a: Entity, b: Entity) => a.get(Position)!.x - b.get(Position)!.x,
  [Position]
)

sorted.each((position) => {
  console.log(position.x)
})
```

Pass the traits read by the comparator in the dependency array. The order refreshes on the next access after membership changes or writes to those traits. Omit the array or pass `[]` to sort on every access.

Active view walks keep their starting order. During a walk, `sorted.has(entity)` follows the base query’s current membership, even if an entity stops matching a `Where` predicate. Re-enter the view after they finish to refresh it. A `for...of` loop keeps its own sequence while the view refreshes on the next access.

Bulk changes run hooks in sorted order. `tables()` returns tables in storage order. A sort keyed on a column you write through `tables()` refreshes the next time you read it, so finish the writes first.

`sorted.entities` checks whether the order needs refreshing, then returns the cached array without an extra copy. Read it once before the loop:

```js
const entities = sorted.entities

for (let i = 0, length = entities.length; i < length; i++) {
  draw(entities[i])
}
```

Treat the array as read-only. Finish reading before accessing the view again or changing membership or sort data. Use the view's traversal methods for guarded walks, or `toArray()` for an independent copy.

### Reading other entities in a query

A query view's `get` finds one entity in the query, such as a relation target or a neighbor met during a walk. It hands over what `each` hands its callback for the selected traits.

```js
const bodies = world.query(Position, Mass)

// One selected trait comes alone, several as a list in selection order
const [position, mass] = bodies.get(entity)
position.x += mass.value

// Select what you need. Read marks a trait you will not write
const positions = bodies.select(Read(Position))

// Targeting is an exclusive relation, so each passes its one target
world.query(Position, Targeting('*')).each((position, target) => {
  position.x += positions.get(target).x
})
```

Use what `get` returns right away. It stays on its entity until the next `get` on the same view or the next `add`, `remove` or `destroy`. Writes are detected as with `set`, and a [tuple](#tuples) field is a tuple cursor as in `each`.

`get` assumes the entity is in the query, so check `bodies.has(entity)` when it may not be.

### Systems

A system is a unit of work that reads or updates the world. For example, a movement system updates positions based on velocity and elapsed time.

Your app decides when systems run and in what order. Wrap a function once with `system()` to give it [its own query views](docs/world/introduction.md#systems).

```js
import { system } from 'koota'

const updateMovement = system((world) => {
  world.query(Position, R(Velocity, Global(Time))).each((position, velocity, time) => {
    position.x += velocity.x * time.delta
    position.y += velocity.y * time.delta
  })
})

// Call it like the function it wraps. Extra arguments and the return value pass through
updateMovement(world)
```

A schedule can be a system too. Keep the steps private to `schedule.ts` and export the system that runs them.

```ts
// schedule.ts
import { system } from 'koota'
import { updateMovement, updateTime } from './systems'

const steps = [updateTime, updateMovement]

export const runSchedule = system((world, now: number) => {
  for (const step of steps) step(world, now)
})
```

The app owns the clock. A headless loop can call `runSchedule(world, now)` directly. A frontend can call it from a `renderFrame` system before syncing the view. With [Vite HMR](#hot-module-replacement-hmr), add, remove or reorder steps and the next call uses the new schedule.

You can query and update the world without a system. With `system()`, Koota can tell which system is using a query and optimize its loop independently.

### Vite plugin

Add [Koota's plugin](docs/frameworks/vite.md) to your Vite 8 config to enable hot module replacement (HMR) and optimize systems.

```js
// vite.config.js
import { koota } from 'koota/vite'
import { defineConfig } from 'vite'

export default defineConfig({ plugins: [koota()] })
```

With React, use `plugins: [react(), koota()]`.

In development, inspect a declaration's [name and source location](docs/frameworks/vite.md#inspecting-a-declaration) with `Position.meta?.name` and `Position.meta?.source`.

#### Hot module replacement (HMR)

[Compatible edits](docs/frameworks/vite.md#what-survives-an-edit) to systems, schedules, actions and traits preserve the running world. Incompatible edits request a restart.

Create the world in a function. Calling `createWorld()` at module scope requires a restart whenever an edit reaches that module, as does removing a live action command. By default, Vite reloads the affected page and leaves worker restarts to the host. [Your app can take over in either environment](docs/frameworks/vite.md#owning-the-restart).

#### Optimizations

The plugin [optimizes systems](docs/frameworks/vite.md#optimizing-systems) in development and production builds. Pass `koota({ optimize: false })` to turn that off, or an object such as `{ columns: false }` to turn off [one optimization](docs/frameworks/vite.md#turning-optimizations-off). The plugin can reuse query keys, hoist callbacks, infer read-only inputs, copy only the fields a read uses, look up relation queries by target, spawn and add traits without creating configs and optimize running totals.

### Devtools

Mount the [devtools](docs/advanced/devtools.md) to look into a running world. A floating panel shows its entities, traits, relations, queries, systems and storage, and lets you edit values while the app runs.

```jsx
import { Devtools } from 'koota/devtools/react'

function App() {
  return (
    <WorldProvider world={world}>
      <Game />
      {/* Vite leaves this out of the production build */}
      {import.meta.env.DEV && <Devtools world={world} />}
    </WorldProvider>
  )
}
```

The panel is plain HTML, so it works in an app without React as well.

```js
import { createDevtools } from 'koota/devtools'

if (import.meta.env.DEV) createDevtools(world)
```

Add the [Vite plugin](#vite-plugin) to show traits and systems by name and link them to their source. Press `Alt+M` (`⌥M` on a Mac) to minimize the panel.

Press `Alt+I` to inspect. Your app knows which entity is under the pointer, so tag it and the panel follows.

```js
import { IsDevtoolsHovered, IsDevtoolsInspecting, IsDevtoolsSelected } from 'koota/devtools'

if (world.has(IsDevtoolsInspecting)) {
  entity.add(IsDevtoolsHovered) // On pointer over, highlights the entity in the panel
  entity.remove(IsDevtoolsHovered) // On pointer out
  entity.add(IsDevtoolsSelected) // On pointer down, opens the entity and ends inspecting
}
```

### Query tips for the curious

Performance and readability are often a tradeoff. The standard patterns are plenty fast, but if you are interested in diving deeper here are some quick tips.

#### Write fast walk callbacks

Create the callback once and keep what it reads and sums in objects.

```js
// ❌ An inline callback that reads a const from outside walks several times slower
// and a sum kept in a variable outside it allocates at every entity
function updateMovement(world) {
  const { delta } = world.get(Time)
  let distance = 0
  world.query(Position, Velocity).each((position, velocity) => {
    position.x += velocity.x * delta
    distance += velocity.x * delta
  })
  return distance
}

// ✅ Sum into an object field or a typed array
const total = { distance: 0 }

// ✅ Create the callback once
// R(Global(Time)) passes the frame value to each and tables
const move = (position, velocity, time) => {
  const step = velocity.x * time.delta
  position.x += step
  total.distance += step
}

function updateMovement(world) {
  total.distance = 0
  world.query(Position, R(Velocity, Global(Time))).each(move)
  return total.distance
}
```

In a nested walk, write the inner callback inline if you use the [Vite plugin](docs/frameworks/vite.md#nested-walks), which turns both walks into one loop. Without the plugin, create the inner callback once and keep the outer entity's values in an object for it to read. To visit each pair once, [walk the tables](#walking-tables) instead, as gravity in the [N-body example](examples/n-body/src/bodies/systems.ts) does.

#### Use `for...of` to break early

`each` and `forEach` visit every entity. Use `for...of` to stop at a match.

```js
let target

// A step costs several times what a step of each does, so walk with each
// and record the match when it is usually far into the query
for (const entity of world.query(Position, IsEnemy)) {
  if (entity.get(Position).x > 100) {
    target = entity
    break
  }
}
```

## APIs in detail until I make docs

These are more like notes for docs. Take a look around, ask questions. Eventually this will become proper docs.

### World

This is where all data is stored. We have methods on entities but this is a bit of a trick, entities don't actually store any data and instead it is operating on the connected world. Each world has its own set of entities that do not overlap with another. Typically you only need one world.

Worlds can have traits, which is our version of a singleton. Use these for global resources like a clock. Each world gets its own entity used for world traits. This entity is not queryable but will show up in the list of active entities making the only way to retrieve a world trait with its API.

```js
const world = createWorld()
// Add singleton traits separately
world.add(Time, Config)

// Spawn an entity with any number of traits
// If initialization fails, Koota discards the handle and its queued edits
// If an add or spawn hook throws, the entity is already live
// Koota finishes queued commands before rethrowing the first error
// Return Entity
const entity = world.spawn()

// Checks if the world has the entity
// Return boolean
const result = world.has(entity)

// Get all entities that match the query parameters
// Returns a QueryView, a live view over the matching entities
const entities = world.query(Position)

// Return the first entity that matches the query
// Return Entity
const entity = world.queryFirst(Position)

// Get the entity that owns an identifier key, see Identifiers
// Return Entity | undefined
const player = world.lookup(Name('player'))

// Get every entity that owns an identifier key
// Return Entity[]
const players = world.lookupAll(DisplayName('kris'))

// The trait API is identical to entity's

// Add a trait to the world
world.add(Time)

// Remove a trait from the world
world.remove(Time)

// Check if the world has a trait
// Return boolean
const result = world.has(Time)

// Returns the trait record for the world
// Return TraitRecord
const time = world.get(Time)

// Sets the trait and triggers a change event
world.set(Time, { current: performance.now() })
// Can take a callback with the previous state passed in
world.set(Time, (prev) => ({
  current: performance.now(),
  delta: performance.now() - prev.current,
}))

// Sets the value if the world has the trait, or adds the trait with the value if it does not
world.upsert(Time, { current: performance.now() })

// Subscribe to add, remove or change events for entity traits
// Return unsub function
const unsub = world.onAdd(Position, (entity) => {})
const unsub = world.onRemove(Position, (entity) => {})
const unsub = world.onChange(Position, (entity) => {})

// Hooks also accept relation pairs for target-specific filtering
const unsub = world.onAdd(ChildOf(parent), (entity, target) => {})
const unsub = world.onAdd(ChildOf('*'), (entity, target) => {})

// Subscribe to entities entering or exiting a query
// Entry starts matching, exit stops matching
// Return unsub function
const unsub = world.onEnter([Position, Velocity], (entity) => {})
const unsub = world.onExit([Position, Velocity], (entity) => {})

// Subscribe to entity lifecycle events
const unsub = world.onEntitySpawn((entity) => {})
const unsub = world.onEntityDestroy((entity) => {})

// Or trait registratoin if you are doing tooling
const unsub = world.onTraitRegistered((trait) => {})

// An array of all entities alive in the world, including non-queryable entities
// This is a copy so editing it won't do anything!
// Entity[]
world.entities

// Returns the world's unique ID (debug-only counter, not packed into entities)
// Return number
const id = world.id

// Run a function with structural changes deferred, as a walk does
// Structural changes, including spawns, apply in call order after the outermost scope
// Return the function's result
world.defer(() => {
  for (const entity of world.query(IsDead)) entity.destroy()
})

// Resets the world as if it were just created, keeping the reference
// Every entity is destroyed first, so onRemove hooks run and can still read world traits
// World traits and every hook are then dropped, so set them up again
// Cannot run inside a walk, a hook or world.defer
world.reset()

// Destroys the world and everything in it, with the same hooks as a reset
// The world cannot be used again
world.destroy()
```

Destroying a world is final, and calling it again does nothing. A destroyed world has no entities and no world traits, and its queries are empty. `spawn` and `reset` throw, as does adding a world trait. `world.destroy(entity)` and `world.remove(entity, Trait)` do nothing, as do the entity methods `entity.destroy()` and `entity.remove(Trait)`, since destroying the world already destroyed the entity, so cleanup code is safe to run after the world is gone. To empty a world and keep using it, call `world.reset()`.

### Entity

An entity is a number encoded with a generation and ID. Every entity is unique even if they have the same ID since they will have different generations. This makes automatic-recycling possible without reference errors. Because of this, the number of an entity won't give you its ID but will have to instead be decoded with `entity.id()`.

```js
// Add a trait to the entity
entity.add(Position)

// Remove a trait from the entity
entity.remove(Position)

// Checks if the entity has the trait
// Return boolean
const result = entity.has(Position)

// Gets the trait record for an entity
// Return TraitRecord
const position = entity.get(Position)
// Fills a record you own instead of allocating one, such as one from record(Position)
// Return the record, or undefined if the entity does not have the trait
entity.get(Position, position)

// Sets the trait and triggers a change event
// With assertions enabled, throws if the entity does not have the trait
entity.set(Position, { x: 10, y: 10 })
// Can take a callback with the previous state passed in
entity.set(Position, (prev) => ({
  x: prev.x + 1,
  y: prev.y + 1,
}))

// Sets the value if the entity has the trait, or adds the trait with the value if it does not
// Triggers a change event, and an add event when the trait is new
entity.upsert(Position, { x: 10 })

// Get the targets for a relation
// Return Entity[]
const targets = entity.targetsFor(Contains)

// Get the first target for a relation
// Return Entity
const target = entity.targetFor(Contains)

// Get the entity ID
// Return number
const id = entity.id()

// Get the entity generation
// Return number
const generation = entity.generation()

// Get the entity's key for an identifier
// Return string | number | undefined
const name = entity.targetFor(Name)

// Destroys the entity making its number no longer valid
entity.destroy()
```

For introspection, `unpackEntity` can be used to get all of the encoded values. This can be useful for debugging.

```js
const { entityId, generation } = unpackEntity(entity)
```

#### World-first calls

Entity methods have a world form that takes the entity first. Both do the same work, so use whichever reads better where you are. The world form needs no lookup from the entity to its world.

```js
world.add(entity, Position)
world.remove(entity, Position)
world.has(entity, Position)
world.get(entity, Position)
world.set(entity, Position, { x: 10, y: 10 })
world.upsert(entity, Position, { x: 10 })
world.changed(entity, Position)
world.targetFor(entity, Contains)
world.targetsFor(entity, Contains)
world.destroy(entity)

// entity.isAlive() is world.has with the entity alone
world.has(entity)

// Hooks take the entity first to listen to that entity alone
world.onChange(entity, Position, (entity) => {})
```

#### Isolated worlds

Entity methods are installed on `Number.prototype` when the first world is created, and worlds share one table that maps each entity to its world. That table holds a world until `world.destroy()` is called. When your code cannot touch globals, such as a library running inside someone else's app, or when a world should be garbage collected by dropping it, create your worlds from `koota/isolated` instead.

```js
import { trait } from 'koota'
import { createWorld } from 'koota/isolated'

const world = createWorld()
const entity = world.spawn(Position)

// An entity is a bare id, so the world does the work
world.get(entity, Position)
AssetMachine.enter(world, entity, Loaded)

// ❌ Entities have no methods, in the types or at runtime
entity.get(Position)
```

- An isolated world owns everything it allocates. Nothing global refers to it, so it is freed when you drop the last reference.
- Each isolated world numbers its entities from zero, so an entity only means something to the world that spawned it.
- An isolated world keeps the same row order whatever else reads it, unless a reader calls `tables()`.
- Importing `koota/isolated` removes the methods from the `Entity` type across the whole program. Everything else is imported from `koota` as usual, and the React and Svelte bindings work unchanged.
- Create all of your worlds from `koota/isolated` or none of them. An entity method called on an entity of an isolated world is not caught, and reaches whichever world from `createWorld` holds that id.

### Assertions

Development builds assert that the various API contracts hold such as entity lifetime, trait membership, relation consistency. They cost about 10% overhead on the various call paths, but are compiled out of production builds by default.

Define `__KOOTA_ASSERTS__` as `true` to retain them in production, or `false` to remove them completely from the application bundle.

### Warnings

Development builds warn about patterns that work but are slow, such as a tuple that mixes numbers with other values. They also warn when a second copy of koota takes over the entity methods. Warnings are separate from assertions and compiled out of production builds by default.

Define `__KOOTA_WARNINGS__` as `true` to retain them in production, or `false` to remove them completely from the application bundle.

### Trait

Traits are self-contained slices of data you attach to an entity to define its state. They serve the same purpose as components in a traditional ECS. We call them traits to avoid confusion with React, Svelte, or web components.

A trait can be created with a schema that describes the kind of data it will hold.

```js
const Position = trait({ x: 0, y: 0, z: 0 })
```

A schema supports primitive values and [tuples](#tuples) with **no** nested objects or other arrays. A trait captures its scalar and tuple defaults when you define it. Use a callback initializer for per-entity values or complex data.

```js
// ❌ Objects, and arrays that are not tuples, are not allowed in trait schemas
const Inventory = trait({
  items: [],
  vec3: { x: 0, y: 0, z: 0 },
  max: 10,
})

// ✅ Use a callback initializer for arrays and objects
const Inventory = trait({
  items: () => [],
  vec3: () => ({ x: 0, y: 0, z: 0 }),
  max: 10,
})
```

> ℹ️ **Why not support nested schemas?**<br>
> It looks obvious to support nested stores, but doing so makes algorithms that work with the data exponentially more complex. If all data can be assumed scalar then any operation is guaranteed to be the simplest and fastest algorithm possible. This is called the First Normal Form in relational database theory. [You can read more here](https://www.dataorienteddesign.com/dodbook/node3.html#SECTION00340000000000000000).

Sometimes a trait only has one field that points to an object instance. In cases like this, it is useful to skip the schema and use a callback directly in the trait.

```js
const Velocity = trait(() => new THREE.Vector3())

// The returned state is simply the instance
const velocity = entity.get(Velocity)
```

Both schema-based and callback-based traits are used similarly, but they have different performance implications due to how their data is stored internally:

1. Schema-based traits use a Structure of Arrays (SoA) storage.
2. Callback-based traits use an Array of Structures (AoS) storage.

[Learn more about AoS and SoA here](https://en.wikipedia.org/wiki/AoS_and_SoA).

#### Required fields

Some values have no sensible default, such as a DOM element or a Three object that only exists once the view mounts. Declare these with `required` and give the value when the trait is added. The type argument is the type of the value, and reads return it without `null`.

```ts
import { required, trait } from 'koota'

// A whole trait value
const Ref = trait(required<HTMLDivElement>())

// A single field next to fields with defaults
const View = trait({ object: required<THREE.Object3D>(), visible: true })

entity.add(Ref(div))
entity.add(View({ object: mesh }))

const view = entity.get(View) // { object: THREE.Object3D, visible: boolean }
```

Adding the trait without its required values is a type error. With [assertions](#assertions) enabled it also throws, and without them the value is left `undefined`.

```ts
// ❌ Both are type errors
entity.add(Ref)
entity.add(View({ visible: false }))
```

`record(Trait)` builds a record from the schema defaults and a required value has none. `View` returns a record with the required value `undefined` so that `get` out can fill it. However, `Ref` is nothing but its required value so no record can be built for it.

```ts
const view = record(View) // { object: undefined, visible: true }
entity.get(View, view) // { object: mesh, visible: true }

// ❌ A type error, and throws
record(Ref)
```

#### Standard JSON Schema

You can [reuse object schemas](docs/trait/introduction.md#standard-json-schema) from libraries that support [Standard JSON Schema](https://standardschema.dev/json-schema), such as Zod 4.2+.

```ts
import { f32, fromStandardSchema, trait } from 'koota'
import { z } from 'zod'

const schema = z.object({
  label: z.string(), // Required on add
  position: z.tuple([z.number(), z.number()]).default([0, 0]),
})

const Marker = trait(schema) // Koota skips validation on writes

const fields = fromStandardSchema(schema) // Spread the fields to choose typed columns
const MapMarker = trait({ ...fields, position: f32(fields.position) }) // Float32Array for GPU uploads
```

#### Tuples

A tuple is a fixed-size field such as a vector, quaternion, matrix or Euler. Its default sets its length, and the field is stored by value like any other primitive.

```js
import { mat4, quat, vec3 } from 'math'

const Transform = trait({
  position: vec3.create(),
  rotation: quat.create(),
  scale: vec3.fromValues(1, 1, 1),
  matrix: mat4.create(),
})

entity.set(Transform, { position: [1, 2, 3] })

// Tuples are copied in and out, so this array never aliases the store
const { position } = entity.get(Transform)
```

In `each` and a view's `get`, a tuple field is a **tuple cursor**. It reads and writes the stored elements in place and is not an array, so array math such as [pmndrs/math](https://github.com/pmndrs/math) works on a copy.

```js
const p = vec3.create()
const m = mat4.create()

world.query(Transform, Velocity).each(({ position, matrix }, velocity) => {
  // Each element is a property named by its index
  position.$0 += velocity.value.$0 * delta

  // at and set take the index as a value
  for (let i = 1; i < 3; i++) {
    position.set(i, position.at(i) + velocity.value.at(i) * delta)
  }

  // Math libraries take arrays, so read copies the tuple out and write stores one
  matrix.write(mat4.fromTranslation(m, position.read(p)))
})
```

> [!NOTE]
>
> - `read()` without an argument returns a new array. In a walk, pass one you keep.
> - `position[0]` does not work on a tuple cursor. Development builds throw.
> - `array` and `offset` say where the tuple is stored, as `array[offset + i]`. A write through `array` is not detected as a change.

Tuples are nonempty, fixed-length lists of numbers, bigints, strings or booleans. For variable-length arrays, use a factory like `trait({ points: (): number[] => [] })`.

#### Structure of Arrays (SoA) - Schema-based traits

When using a schema, each property is stored in its own array. This can lead to better cache locality when accessing a single property across many entities. This is always the fastest option for data that has intensive operations.

```js
const Position = trait({ x: 0, y: 0, z: 0 })

// Internally, this creates a store structure like:
const store = {
  x: [0, 0, 0, ...], // Array for x values
  y: [0, 0, 0, ...], // Array for y values
  z: [0, 0, 0, ...], // Array for z values
}
```

A tuple field is one array with each entity's components side by side.

```js
const Body = trait({ velocity: [0, 0, 0], mass: 1 })

// Internally, this creates a store structure like:
const store = {
  velocity: [x0, y0, z0, x1, y1, z1, ...], // Three values per entity
  mass: [1, 1, ...],
}
```

#### Typed numeric columns

Table and sparse traits can store numbers and tuples in [typed arrays](docs/trait/introduction.md#typed-numeric-columns). Wrap a field's default to choose its type. `tables()` hands out the arrays of table traits directly. For a sparse trait, a tuple cursor's `array` and `offset` in `each` give the array and where the entity's tuple starts.

```js
import { f32, trait, u8 } from 'koota'

const Body = trait({ position: f32([0, 0]), opacity: u8(255) })
const body = world.spawn(Body)

for (const { table } of world.query(Body).tables()) {
  const { position, opacity } = table.columns
  for (let row = 0; row < table.count; row++) {
    position[row * 2] += 1 // Float32Array, two values per row
    opacity[row] = 128 // Uint8Array, one value per row
  }
}

body.get(Body) // { position: [1, 0], opacity: 128 }
```

Use the arrays right away, since a later structural change can replace them.

A numeric tuple can be any length and can be made by code, as in `i32(Array(127).fill(0))`. A tuple cursor names each element, as in `$0`, for up to 16 elements. A longer tuple, or one of a length the type does not know, is reached with `at` and `set`.

> 👉 **Numeric conversions**<br>
> Integers (`i8`, `i16`, `i32`, `u8`, `u16`, `u32`) truncate fractions and wrap on overflow, so `u8(-1)` stores `255`. Floats (`f16`, `f32`, `f64`) round to the chosen precision. `f16` requires `Float16Array` support.

#### Array of Structures (AoS) - Callback-based traits

When using a callback, each entity's trait data is stored as an object in an array. This is best used for compatibility with third party libraries like Three, or class instances in general. The callback must return an object, or `null` for a reference that is empty until set. Primitive data belongs in a schema field.

```js
const Velocity = trait(() => ({ x: 0, y: 0, z: 0 }))

// Internally, this creates a store structure like:
const store = [
  { x: 0, y: 0, z: 0 },
  { x: 0, y: 0, z: 0 },
  { x: 0, y: 0, z: 0 },
  // ...
]

// Similarly, this will create a new instance of Mesh in each index
const Mesh = trait(() => new THREE.Mesh())
```

#### Tables as records

An entity keeps its identity even when its row moves. Tracking that identity costs time and memory. In a fixed grid, coordinates already identify each cell, so one entity can represent the whole grid.

With `trait(schema)`, each record holds one row. With `trait([schema])`, each record holds a whole table.

```js
const Cells = trait([{ heat: f32(0) }])
const grid = world.spawn(Cells)
const cells = grid.get(Cells)

const width = 64
cells.resize(width * width)
cells.columns.heat[5 * width + 3] = 1 // Cell (3, 5)
grid.changed(Cells) // Notify subscribers after writing
```

A query for `Cells` visits grids. Use an entity per cell when cells need their own traits, relations or events.

`get` returns the live [table](docs/trait/introduction.md#tables-as-records). Growing it can replace the arrays, so read them from `columns` again after `resize`.

#### Storage

A trait's storage decides where its records live. Koota chooses between two strategies.

- **Table.** Entities with the same table traits share a table and sit in adjacent rows, which makes walks fast. Adding or removing the trait moves the entity's row to another table. Every plain trait starts here.
- **Sparse.** Records are kept by entity id. Adding or removing the trait moves nothing, and a walk looks up each entity.

Koota moves a trait to sparse storage when entities keep gaining and losing it, or when combinations of tags split entities into many small tables. Each world chooses for itself, and only as part of a spawn, add, removal or destroy, never because of a walk or a listener. A move keeps every value and fires no hooks, and the trait stays sparse until a query asks for it with `tables()` or the world resets. Declare a trait sparse when you know it comes and goes.

##### Specifying storage

`setStorage` prevents automatic moves. It throws if a world has already used the trait or if the trait is a machine state (always sparse).

```js
// A tag that toggles every few frames
const IsHovered = trait().setStorage('sparse')

// Keep positions in tables
const Position = trait({ x: 0, y: 0 }).setStorage('table')

IsHovered.storage // 'sparse'
```

`tables()` needs table storage. It moves traits that Koota made sparse back to tables when it can, and throws if you set one to sparse.

#### Trait record

The state of a given entity-trait pair is called a trait record and is like the row of a table in a database. When the trait store is SoA the record returned is a snapshot of the state while when it is AoS the record is a ref to the object inserted there. A tag has no data, so it has no record and `get` returns `undefined`. Check for it with `has`.

```js
// SoA store
const Position = trait({ x: 0, y: 0, z: 0 })
entity.add(Position)
// Returns a snapshot of the arrays
const position = entity.get(Position)
// position !== position2
const position2 = entity.get(Position)

// AoS store
const Velocity = trait(() => ({ x: 0, y: 0, z: 0 }))
entity.add(Velocity)
// Returns a ref to the object inserted
const velocity = entity.get(Velocity)
// velocity === velocity2
const velocity2 = entity.get(Velocity)
```

To read a SoA trait without allocating, pass a record you own. Koota fills it in place and returns it. `record(Trait)` creates one from the schema defaults with its own copy of every tuple, so make it once and reuse it. It takes a relation too, shaped by its store. AoS traits return their stored value, so they take no record.

```js
const transform = record(Transform) // allocates once

for (const entity of world.query(Transform)) {
  entity.get(Transform, transform) // refills it in place
  vec3.add(transform.position, transform.position, offset)
  entity.set(Transform, transform) // copies back without allocating
}
```

Note: A record from an earlier `get` works too!

Use `TraitRecord` to type this state.

```ts
type PositionRecord = TraitRecord<typeof Position>
```

#### Typing traits

Koota infers field types from their defaults. Pass a record type to `trait<T>()` when a default such as `null` only describes part of the field's type.

```ts
type AttackState = {
  stages: { damage: number }[] | null
  range: [number, number]
}

const Attack = trait<AttackState>({
  stages: null,
  range: [0, 0],
})
```

Koota stores `range` as a packed tuple. In `each`, read or write its elements with `attack.range.$0` and `attack.range.$1`.

If you declared `AttackState` as an interface, use `trait<Pick<AttackState, keyof AttackState>>(...)` to [give it an implicit index signature](https://github.com/microsoft/TypeScript/issues/15300).

### Query

`world.query(...)` returns a [query view](#query-views). Use it to [walk the matches](#walking-a-query), [change them in a batch](#batch-operations) or [sort them](#ordered-query-views).

#### Defining queries

Pass traits and optional [query modifiers](#query-modifiers) to `world.query`.

```js
// Match entities with both Position and Velocity
world.query(Position, Velocity)

// Exclude frozen entities
world.query(Position, Velocity, Not(IsFrozen))

// Reuse a definition across worlds. Each world has its own view
const movementQuery = createQuery(Position, Velocity)
const moving = world.query(movementQuery)
```

#### Query all entities

```js
world.query() // All queryable entities
world.entities // All live entities, including the world entity
```

#### Excluding entities from queries

Add `IsExcluded` to hide an entity from queries. Koota uses this tag for its own system entities.

```js
const entity = world.spawn(Position)
entity.add(IsExcluded)

world.query(Position).has(entity) // false
world.has(entity) // true
```

## React

See the [React API documentation](docs/frameworks/react.md).

## Svelte

See the [Svelte API documentation](docs/frameworks/svelte.md).
