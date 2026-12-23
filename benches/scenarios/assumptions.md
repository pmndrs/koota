# The app the scenarios assume

These are the assumptions about the common Koota app. A design choice is judged first by what it does for an app of this shape, and a scenario should say which of them it exercises or which it deliberately leaves.

## Assumptions

1. **Tens of traits.** About 15 is typical. Serious apps pass 64.
2. **Small traits.** Two fields is typical, and about a quarter of traits hold one object, such as a mesh or a physics body.
3. **Composition.** An entity is spawned with about three traits and gains a few more while it lives.
4. **Mostly state and identity.** Entities are things with identity. Bulk numeric data, such as particles, usually lives outside the ECS.
5. **Hundreds of entities**, across tens of trait sets. Above 1,000 is rare.
6. **Many systems, each reading a few traits.** A system queries for a subset of what its entities hold, and it usually writes to what it reads.
7. **Adds and removes come in bursts.** Flags are the exception. They change steadily, on a few entities at a time.
8. **Reads by entity are at least as common as walks.** UI, events, relations, hooks and subscriptions all read one entity at a time.
9. **Queries are written inline** and called every frame or every render.
10. **No annotations.** Users do not declare storage, so whatever is undeclared must already be fast.

## What follows for performance

At this size memory layout matters little, since a few hundred entities fit in the first-level cache however they are arranged. What a frame pays for is the fixed cost of each call:

- an inline query and the start of a walk
- one flag added or removed
- one `get`, `set` or `has`
- a hook or subscription firing
- reading or writing an object-valued trait
- creating a world

Cost per entity inside a long walk is the minority case. It still matters for the rare large app, which is the one that can be asked to declare its storage or that an engine could detect.

## Where the assumptions come from

A survey on 2026-11-29 of 36 public repositories that use Koota, read from source. Nothing was run.

| Measure                   | Finding                                                                |
| ------------------------- | ---------------------------------------------------------------------- |
| Entities                  | Median about 25. 24 of 36 under 100, 34 under 1,000, none above 10,000 |
| Traits per app            | Median 14, range 2 to 134. Two apps exceed 60                          |
| Trait kinds               | 19% tags, 53% plain fields, 28% hold an object                         |
| Fields per trait          | Median 2, 90th percentile 6                                            |
| Traits given at spawn     | Median 3, 90th percentile 7                                            |
| React hooks               | 23 of 36, and 2 more with their own Solid or Svelte bindings           |
| Add and remove at runtime | 20 of 36, nearly all flags and short-lived state                       |
| Relations                 | 13 of 36, mostly a parent link                                         |
| Queries                   | Almost all inline                                                      |

The two largest apps in the sample are reactive user interfaces. They read through hooks, subscriptions and `entity.get`, and use no bulk walk.

Limits of the survey:

- Entity counts for the larger apps are estimates from the shape of the app.
- The sample leans toward jam games, toys and projects derived from starters.
- Private and commercial apps are not visible.

So the numbers are a floor on app size. Assumption 5 is set above the survey's median for that reason.

## App profiles

An app is a simulation, which changes its world every frame, and often a front end that projects it. Four dimensions describe one. The first three each ask how much there is and how often it changes.

| Dimension      | How much                                    | How it changes                                                |
| -------------- | ------------------------------------------- | ------------------------------------------------------------- |
| **Data**       | Light or heavy, by the fields of an entity  | Cold or hot, by the share of entities written each frame      |
| **Traits**     | Uniform or varied, by the sets of traits    | Steady or dynamic, by spawns, destroys, adds and removes      |
| **Links**      | None, one parent or many, by links per node | Fixed or rewired                                              |
| **Projection** | Headless, polled or reactive                | A polled front end walks the world and a reactive one is told |

Three things are not dimensions:

- **Fragmentation** is what an engine makes of varied traits and links, so the benches measure it.
- **Storage** is picked by Koota from how the traits behave. A scenario sets the behavior and never the storage.
- **How a link is written**, as a relation or a plain field. The plain field is the control.

A profile describes an app and is not a grid to fill. These are the example apps, read from source. An entity counts as heavy above 10 fields.

| App             | Data        | Traits           | Links                               | Projection | Scenario   |
| --------------- | ----------- | ---------------- | ----------------------------------- | ---------- | ---------- |
| N-body          | Light, hot  | Uniform, steady  | None                                | Polled     | N-body     |
| Boids           | Light, hot  | Uniform, steady  | Up to 7 each, rewired a few a frame | Polled     | Flock      |
| Party particles | Heavy, hot  | Uniform, dynamic | None                                | Polled     | Particles  |
| React 120       | Heavy, hot  | Uniform, steady  | None                                | Reactive   | Card table |
| Cards           | Heavy, hot  | Uniform, steady  | One parent in order, mostly fixed   | Reactive   | Card table |
| Revade          | Heavy, hot  | Varied, dynamic  | One target, rewired by spawns       | Reactive   | Skirmish   |
| Minecraft-like  | Heavy, cold | Varied, dynamic  | Several kinds of one, mostly fixed  | Reactive   | Sandbox    |

The plain app with Koota as its state is cold and reactive, which is the shape of cold UI. Flock and skirmish leave out the search for neighbors, and skirmish and sandbox leave out the front ends of their apps.

## The scenarios

Each scenario protects a performance assumption. Its bench file opens with that assumption, the dimensions of the app and the axes the groups vary. Two scenarios can exercise the same operation for different reasons. Movement asks what three ordinary walks cost. N-body amplifies the cost of a single row.

The scenarios use the common app size and let Koota choose storage. Every count below is per frame at 512 entities.

**One profile each.** Each sits in one place on the dimensions and carries the groups that isolate an axis.

| Scenario     | Data        | Traits  | Links               | A frame                                                                   |
| ------------ | ----------- | ------- | ------------------- | ------------------------------------------------------------------------- |
| Movement     | Light, hot  | Steady  | None                | Three walks write every entity                                            |
| Particles    | Light, hot  | Dynamic | None                | 16 spawn, 256 move and age, 32 cool and 16 are destroyed                  |
| Agent states | Light, cold | Dynamic | One target, rewired | 80 tags and 32 targets change, then walks count who is in which state     |
| Unit lookup  | Light, cold | Steady  | None                | 128 hits are looked up by entity, 2 writes, no walk                       |
| Actor parts  | Light, hot  | Steady  | One parent, fixed   | 448 parts follow their actor and 64 actors fit their bounds around them   |
| Squads       | Light, hot  | Steady  | One parent, rewired | 16 units change squad, every unit steers by its squad, 32 squads resupply |
| Inventory    | Light, cold | Dynamic | One parent, rewired | 16 items change owner, 8 are replaced, a chest takes its 16 items along   |
| Ownership    | Light, cold | Steady  | One parent, fixed   | Look up owners of 128 items, list 4 owners' items and update 2 items      |
| Flock        | Light, hot  | Steady  | 6, fixed or rewired | Every boid compares its links before three walks read them                |

**Projection.** The same simulation with and without a front end. A front end is plain objects and no framework, and `integrations` measures React itself.

| Scenario   | Data        | Front ends                 | A frame                                                                           |
| ---------- | ----------- | -------------------------- | --------------------------------------------------------------------------------- |
| Card table | Heavy, hot  | Headless, polled, reactive | Cards are dragged, changed and replaced, so 16 subscriptions are made and 48 fire |
| Cold UI    | Light, cold | Headless, reactive         | 4,096 subscriptions are held and 27 fire. None is made or dropped                 |

**Whole apps.** Skirmish and sandbox mix every dimension, as Revade and the Minecraft-like example do. They show that a change reached an app of that shape and not which axis did it.

**One property each.**

- **N-body** measures the cost of a row at scale. The 512 bodies make 262,144 pair comparisons plus 512 outer visits. The large size stops at 2,048 bodies, about four million pairs.
- **Neighbors:** the cost of a read by entity at scale. Each particle reads about 50 others.
- **Scene graph** uses change tracking to find edits to 1% or 10% of the same tree and propagates them to descendants.
- **Dungeon:** a level of about 20 archetypes that mixes plain fields, tuples and objects.
- **Crowd:** many flags that change on entities with data.
- **Tweens:** short lived data on entities that live on.

N-body and neighbors churn their world before they spawn. This scatters the ids so a walk by id cannot rely on spawn order. The timed work is steady.

### Investigating a regression

Start with the frame. Compare how much time the same change added to each group, then use the parts to locate the cost. Each part runs in its own world after warmup, so the individual timings may not add up to the frame time.

| Scenario     | Where to look first                                                                                                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Movement     | A similar increase with 96 and 1,536 row visits points to starting the walks. A larger increase at 12 kinds points to switching tables.                |
| Particles    | Compare steady with dynamic for births, deaths and heat changes. A further increase in heavy points to handling the extra fields.                      |
| Agent states | `change states` times edits and query maintenance. `count states` repeats the three filtered walks on the same settled world.                          |
| Unit lookup  | Both groups read by entity. If only the 12-kind group slows down, check how a read finds the row.                                                      |
| Actor parts  | `follow the actor` reads the parent from each part. `fit bounds` finds the parts from each parent. Neither changes a link.                             |
| Squads       | Compare `transfer` with `steer` and `resupply` for the two directions of traversal. The `move` walk uses tables alone.                                 |
| Inventory    | Check `trade` for changing owners, `replace a chest` for cascading destruction and `open` for listing items.                                           |
| Ownership    | Compare `owner of an item` with `items of an owner`. Both relation lookups should stay level across kinds. Only the field control scans all the items. |
| Flock        | Compare `relink` across swap rates. If fixed also slows down, check target enumeration and the three walks in `steer`.                                 |
| Card table   | Compare each front end with headless. Check extra walks in polled and mounting, subscription and delivery in reactive.                                 |
| Cold UI      | A wider gap to headless points to delivering changes to a few listeners among many. No subscriptions are made or dropped.                              |
| Skirmish     | Check movement, particles and unit lookup. If those hold steady, profile the frame where targeting, movement and replacement run together.             |
| Sandbox      | Check individual reads, first-match queries and the events that maintain the block grid.                                                               |
| N-body       | If the gap to `tables()` widens, check the inner `each` loop. If both slow down, check the shared layout and numeric work.                             |
| Neighbors    | Compare `entity.get`, `world.get` and `view.get` on the same particles to separate a reader from the storage they share.                               |
| Scene graph  | Check `Changed` for a cost shared by both groups. A larger increase with more edits suggests ancestor reads or repeated subtree walks.                 |
| Dungeon      | If only the static flags group slows down, check how Koota detects small tables at spawn. Otherwise check the mixed layouts and the outline tag.       |
| Crowd        | Compare automatic storage with both pins. Use `flag changes`, `walk all` and `walk flagged` to distinguish moving data from finding matches.           |
| Tweens       | Compare automatic storage with both pins. Check `start and advance tweens` for short-lived data and `draw all` for the permanent data.                 |

### Reading an axis

A scenario on its own says that something got slower. Compare frame times within one run, keeping the size and link representation the same unless that is what the comparison tests.

| Axis                        | Reference group        | Compare with                  |
| --------------------------- | ---------------------- | ----------------------------- |
| Data, light to heavy        | Particles              | Particles heavy               |
| Data, cold to hot           | Movement 1 in 16 moves | Movement one kind             |
| Data, share of nodes edited | Scene graph (1% dirty) | Scene graph 10% dirty         |
| Traits, uniform to varied   | One kind               | 12 kinds with the same fields |
| Traits, steady to dynamic   | Particles steady       | Particles                     |
| Links, none to one or many  | Field or list control  | Relation in the same scenario |
| Links, fixed to rewired     | Flock fixed            | Flock settled or scattered    |
| Projection, hot             | Card table headless    | Card table polled or reactive |
| Projection, cold            | Cold UI headless       | Cold UI reactive              |

- Unit lookup is expected to stay at 1.0x with 12 kinds. A lookup by entity does not notice fragmentation.
- A plain field also changes how the frame finds its entities. A link is compared with what an app would write without it.
- One link and many are not compared with each other, only each with its control.
- Every particle group moves and ages 256 particles and cools 32. The dynamic groups spawn and destroy particles and add and remove heat. The steady group resets the timers in place.
- Flock compares all six neighbors of each boid in every group. At the app size, the fixed group swaps no neighbors, the settled group swaps four per frame and the scattered group swaps sixteen.
- Scene graph edits 5 distinct nodes per frame in the default group and 51 in `10% dirty`. The percentages describe direct edits after the initial propagation. A group edit also visits its descendants, and two edits can reach the same subtree.

### Controls

A control runs the work of a scenario another way and is tagged `@control`. It explains a scenario and is not a regression test.

- **Field or list:** a link written without a relation. Actor parts, squads, inventory, ownership and flock carry one.
- **Pinned storage**, also tagged `@pinned`: the traits that come and go, held in tables or by entity id. Crowd and tweens carry both.

```sh
pnpm bench scenarios/ --no-controls   # the scenarios alone
pnpm bench scenarios/ '@control'      # the controls alone
pnpm bench scenarios/crowd            # a scenario beside its controls
```

### The storage Koota picks

Crowd, tweens and the second group of dungeon depend on the storage Koota picks.

- **The pick is part of what is measured.** Their warm up ends before Koota has picked. A `frame` bench makes the move within its first hundred frames. A part that only walks, such as `draw all`, stays in the layout the warm up left.
- **The scenario should stay level with the faster pin**, which is entity ids in both. If both pins move with the scenario, the pick is not the cause.
- **At 512 entities** crowd is level with it and tweens takes 1.1 times as long. Pinned to tables they take 4.5 and 1.7 times as long.
- **At 16,384 entities** tweens takes about 1.5 times as long as the faster pin. This is open.

### What a subscription costs

- **Card table** mounts and unmounts while the world is hot, so it loads subscribing.
- **Cold UI** holds its subscriptions and changes little, so it loads telling the few that hear.
- **At 16,384 files** cold UI takes 33 times as long reactive as headless. A listener that hears of a change costs about 150 ns at 512 files and about 440 ns at 16,384. This is open.

### Not covered

- `defer` is in no bench.
- Relations that store data and `Or`, `Added` and `Removed` queries are only in the benches of `api`, which make one call at a time.

### Before and after

To see what a change to Koota affects, name a run of every scenario before it and compare after it.

```sh
pnpm bench scenarios/ --no-controls -n before
pnpm bench baseline before
pnpm bench scenarios/ --no-controls -n after
pnpm bench compare after
```

## What each storage costs

A trait starts in a table. Koota moves it to entity ids when it keeps coming and going or when it splits the entities into many small tables.

| A trait that is               | In a table                                                             | By entity id                                                        |
| ----------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Held for life and walked      | Rows of one archetype sit side by side and a walk reads them in order  | A walk follows entity ids, which scatter as the world churns        |
| Read by entity                | One lookup of the row, then the value                                  | One lookup by id                                                    |
| Added or removed              | The row moves, which copies every value the entity holds               | A bit flips and nothing moves. A mark flips too if walks pick by it |
| Used to pick a walk           | Only the rows that match are visited                                   | Only the rows marked for it are visited, one bit per row            |
| One of many independent flags | Each combination is its own archetype, so walks cross hundreds of them | The entities stay in one archetype                                  |

## How a walk is written

These change the time of a walk by more than most changes to Koota do, so check them first when a walk moves.

- **A term that can be written is checked on every row once its trait has a change hook.** `R` leaves the check out. The scenarios mark what they only read with `R`.
- **A callback that closes over a `const` takes close to five times as long as a loop by hand.** `Global` hands the value to `each` as an argument instead.
- **An inner callback made per row is slower than one declared once**, and a sum it keeps in a variable is boxed for every pair.
- **`each` costs about 0.25 ns an entity more than `tables()`**, for the entity, the index and the place of each cursor.
