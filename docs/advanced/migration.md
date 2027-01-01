---
title: Migrating from 0.6
description: What changed since 0.6 and how to update your code
nav: 14
---

Most changes since 0.6 are renames. A few change how code behaves, and each of those has a section of its own.

## Renamed

Each of these is a search and replace.

```js
// ❌ Also cacheQuery
createQuery(Position, Velocity)
// ✅ A query is a definition like a trait, and the same terms always give the same one
query(Position, Velocity)

// ❌
world.onQueryAdd([Position, IsEnemy], (entity) => {})
world.onQueryRemove([Position, IsEnemy], (entity) => {})
// ✅ Entities enter and exit a query. Add and remove are what happens to a trait
world.onEnter([Position, IsEnemy], (entity) => {})
world.onExit([Position, IsEnemy], (entity) => {})

// ❌
entity.changed(Mesh)
// ✅ It is a command, and the old name read like a question
entity.markChanged(Mesh)
```

## Removed

Each of these had another way to say the same thing, or nothing left to say.

```js
// ❌ Also autoRemoveTarget: true
relation({ autoDestroy: 'source' })
// ✅ Three names did the same thing
relation({ autoDestroy: 'orphan' })

// ❌ The flag kept the write from reporting a change
entity.set(Position, { x: 10 }, false)
// ✅ A write always reports its change
entity.set(Position, { x: 10 })

// ❌
unpackEntity(entity).worldId
// ✅ Worlds share one space of ids, which lifts the limit of 16 worlds
unpackEntity(entity) // { entityId, generation }
```

> [!IMPORTANT]
> TypeScript reports all of these. Plain JavaScript ignores the old relation options and the `false` flag without an error, so search your code for them.

`universe` and `shallowEqual` were internals and are gone.

## Query results are live views

`world.query` used to copy its matches into a new array on every call. It now returns a live view that reads straight from storage and follows the world. A view has no index access and no array methods besides `map` and `forEach`.

```js
const enemies = world.query(IsEnemy)

enemies.length
for (const entity of enemies) draw(entity)
enemies.forEach((entity) => draw(entity))
enemies.map((entity) => entity.id())

// ❌ A view has no indices
enemies[0]
// ✅
enemies.first

// ❌ Nor the other array methods
enemies.filter((entity) => entity.has(Weapon))
// ✅ Copy the view first, also to keep the matches as they are now
enemies.toArray().filter((entity) => entity.has(Weapon))
```

> [!NOTE]
>
> - `sort` no longer sorts the result in place. It returns an [ordered view](../query/introduction.md#ordered-views) and leaves the query as it was.
> - React's `useQuery` returns a plain array of entities. To walk trait values, query the world from `useWorld`.

## Walking a query

Koota now detects writes by itself, so one walk serves reading and writing. `each` replaces `updateEach` and `readEach`, and passes trait values as arguments in place of one array. Add `Self` or `Index` to the terms to get the entity or its position.

```js
import { Index, Self } from 'koota'

// ❌ One array of values, then the entity and the index
world.query(Position, Velocity).updateEach(([position, velocity], entity, index) => {
  position.x += velocity.x
})

// ✅ Values as arguments, with the entity and the index as terms
world.query(Position, Velocity, Self, Index).each((position, velocity, entity, index) => {
  position.x += velocity.x
})
```

> [!NOTE]
> The `changeDetection` option is gone. `each` reports a write when a value changes and something observes the trait, such as `onChange` or a `Changed` query. Wrap a trait in [`R`](query-modifiers.md#read) to say you only read it, and call `entity.markChanged(Trait)` to report a change yourself.

## Stores are tables

Koota moved to table based storage. Tables are now a basic concept and replace stores. A store was indexed by entity id, while a table has a row for each entity, so `getStore` has no direct replacement. `tables()` hands out the columns of every table that matches a query.

```js
// ❌ A store indexed by entity id
world.query(Position).useStores(([position], entities) => {
  for (const entity of entities) position.x[entity.id()] += 1
})

// ✅ Columns indexed by row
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

Two ideas drive these changes. One hook or one query should be enough to keep something in sync, and Koota keeps nothing of a destroyed entity.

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

A call that quietly does nothing hides a bug, so Koota now checks your calls while you develop. Two mistakes that 0.6 ignored throw an error with a code.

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

Destroying a world releases everything it holds, so `world.destroy()` is now final. A destroyed world could be used again in 0.6, and now `spawn` throws. Call `world.reset()` to empty a world and keep using it.

## Ordered relations

The value of an ordered relation was an array. It is now a view like a query's, so it can walk trait values in order with `select` and `each`.

```js
const children = parent.get(OrderedChildren)

// ❌
children.push(child)
children.unshift(child)
children.splice(index, 1)
// ✅
children.add(child)
children.insert(child, 0)
children.remove(child)

children.moveTo(child, 2)
children.at(0)
```

## Types

Types follow the names above.

- `QueryResult` is now `QueryView`, and `OrderedList` is `MutableOrderedView`.
- `QueryModifier` is now `Modifier`, `TraitType` is `StoreType`, `ExtractIsTag` is `IsTag` and `$queryRef` is `$query`.
- `WorldOptions`, `QueryResultOptions`, `EventType`, `ExtractStore`, `StoresFromParameters` and `RelationInputTarget` are gone with what they typed.
- `TraitInstance`, `TraitData` and `QueryInstance` are gone. They described how Koota stores a world.
