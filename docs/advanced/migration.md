---
title: Migrating from 0.6
description: What changed since 0.6 and how to update your code
nav: 14
---

Most changes since 0.6 are renames. A few change how code behaves, and each of those has a section below.

## Renames and removals

| 0.6                                                                  | Now                                               |
| -------------------------------------------------------------------- | ------------------------------------------------- |
| `createQuery(...)`, `cacheQuery(...)`                                | `query(...)`                                      |
| `result.updateEach(([a, b]) => {})`, `result.readEach(...)`          | [`view.each((a, b) => {})`](#walking-a-query)     |
| `result.useStores(...)`, `getStore(world, Trait)`                    | [`view.tables()`](#stores-are-tables)             |
| `world.onQueryAdd`, `world.onQueryRemove`                            | `world.onEnter`, `world.onExit`                   |
| `entity.changed(Trait)`                                              | `entity.markChanged(Trait)`                       |
| `entity.set(Trait, value, false)`                                    | Removed. A write always reports the change        |
| `relation({ autoRemoveTarget: true })`, `autoDestroy: 'source'`      | `relation({ autoDestroy: 'orphan' })`             |
| `createWorld({ traits: [Time] })`                                    | `createWorld(Time)`                               |
| `createWorld({ lazy: true })`, `world.init()`, `world.isInitialized` | Removed. Create the world when you need it        |
| `unpackEntity(entity).worldId`                                       | Removed. An entity no longer holds its world's id |
| `universe`, `shallowEqual`                                           | Removed                                           |

> [!IMPORTANT]
> TypeScript reports each of these. Plain JavaScript ignores `autoRemoveTarget`, `autoDestroy: 'source'` and the `false` flag without an error, so search for them.

## Query results are live views

`world.query` returned an array of the entities that matched at the time. It now returns a live view that follows the world, with no index access and no array methods besides `map` and `forEach`.

```js
const enemies = world.query(IsEnemy)

enemies.length
enemies.first // Was enemies[0]

for (const entity of enemies) draw(entity)
enemies.forEach((entity) => draw(entity))
const ids = enemies.map((entity) => entity.id())

// Copy the view for anything else an array does, or to keep the matches as they are now
const armed = enemies.toArray().filter((entity) => entity.has(Weapon))
```

> [!NOTE]
>
> - `sort` no longer sorts the result in place. It returns an [ordered view](../query/introduction.md#ordered-views) and leaves the query as it was.
> - React's `useQuery` returns a plain array of entities. To walk trait values, query the world from `useWorld`.

## Walking a query

`each` replaces `updateEach` and `readEach`. It passes trait values as arguments in place of one array. Add `Self` or `Index` to the terms to get the entity or its position.

```js
import { Index, Self } from 'koota'

// 0.6
world.query(Position, Velocity).updateEach(([position, velocity], entity, index) => {
  position.x += velocity.x
})

// Now
world.query(Position, Velocity, Self, Index).each((position, velocity, entity, index) => {
  position.x += velocity.x
})
```

> [!NOTE]
> The `changeDetection` option is gone. `each` reports a write when a value changes and something observes the trait, such as `onChange` or a `Changed` query. Wrap a trait in [`R`](query-modifiers.md#read) to say you only read it, and call `entity.markChanged(Trait)` to report a change yourself.

## Stores are tables

A store was indexed by entity id. Traits now live in tables with a row for each entity, so `getStore` has no direct replacement. `tables()` hands out the columns of every table that matches a query.

```js
// 0.6
world.query(Position).useStores(([position], entities) => {
  for (const entity of entities) position.x[entity.id()] += 1
})

// Now
for (const { table, archetype } of world.query(Position).tables()) {
  const { x } = table.columns
  for (let row = 0; row < table.count; row++) {
    x[row] += 1
    // The entity of a row, if you need it
    archetype.entities[row]
  }
}
```

With several traits, `table.columns` is a list in query order, as in `const [position, velocity] = table.columns`. See [whole tables](../query/introduction.md#whole-tables) for the rules that come with raw columns.

## Structural changes wait for the walk

A spawn, add, remove or destroy made inside `each`, `forEach` or a hook used to apply at once. It now waits until the walk or hook ends, so every entity is visited with its traits intact.

```js
world.query(Health, Self).each((health, entity) => {
  if (health.current <= 0) entity.destroy()

  // The destroy is held until the walk ends
  entity.isAlive() // true

  // The trait is not there yet, so pass its value with the add
  entity.add(Stunned({ seconds: 2 }))
  entity.has(Stunned) // false
})
```

> [!NOTE]
> A `for...of` loop over a view is your own loop and defers nothing. Wrap it in [`world.defer`](../world/introduction.md#deferring-changes) to get the same behavior.

## Events and tracking

- **`onChange` also runs when a trait is added**, including at spawn. It used to run only for later writes.
- **The first read of `Changed` returns every current match.** It used to be empty.
- **`Removed` starts at its first read, which is empty.** It used to report removals made before that.
- **`Removed` reports living entities only.** A destroyed entity is never reported, and `each` gets no value for the removed trait. To read a value on its way out, use `onRemove`, which runs before anything is removed.
- **`Removed` takes plain traits only.** Use `onRemove` for relations.
- **A relation in a query needs a target.** Write `Added(ChildOf('*'))` where 0.6 took `Added(ChildOf)`.

```js
// Runs for entity.remove(Mesh) and entity.destroy(), while the value can still be read
world.onRemove(Mesh, (entity) => {
  scene.remove(entity.get(Mesh))
})
```

## Mistakes throw in development

Koota now checks your calls while you develop. Two mistakes that 0.6 ignored throw an error with a code.

```js
const entity = world.spawn()

// ❌ Throws [TRAIT_PRESENT]. Add the trait first, or use upsert
entity.set(Position, { x: 10 })

entity.destroy()

// ❌ Throws [ENTITY_ALIVE]. Only isAlive() and world.has(entity) accept a destroyed entity
entity.has(Position)
```

The checks are off in production. See [assertions](asserts.md) for the full list and how to turn them off.

## Worlds

`world.destroy()` is final. A destroyed world could be used again in 0.6, and now `spawn` throws. Call `world.reset()` to empty a world and keep using it.

## Ordered relations

The value of an ordered relation was an array. It is now a view with methods of its own.

```js
const children = parent.get(OrderedChildren)

children.add(child) // Was children.push(child)
children.insert(child, 0) // Was children.unshift(child)
children.remove(child) // Was children.splice(index, 1)
children.moveTo(child, 2)
children.at(0)
```

## Types

| 0.6                                                                                                              | Now                                                 |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `QueryResult`                                                                                                    | `QueryView`                                         |
| `OrderedList`                                                                                                    | `MutableOrderedView`                                |
| `QueryModifier`                                                                                                  | `Modifier`                                          |
| `TraitType`                                                                                                      | `StoreType`                                         |
| `ExtractIsTag`                                                                                                   | `IsTag`                                             |
| `$queryRef`                                                                                                      | `$query`                                            |
| `WorldOptions`, `QueryResultOptions`, `EventType`, `ExtractStore`, `StoresFromParameters`, `RelationInputTarget` | Removed                                             |
| `TraitInstance`, `TraitData`, `QueryInstance`                                                                    | Removed. They described how Koota stores its worlds |
