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

## How the scenarios follow them

Each scenario has the size of the common app, except one that breaks the assumptions on purpose. Every scenario runs as an app would write it, with no storage declared, as assumption 10 says. No scenario pins storage.

Some scenarios carry controls, which run the same work another way and are tagged `@control`. One kind writes a link as a plain field or list. The other, tagged `@pinned`, pins the storage of the traits that come and go. A control explains a scenario and is not a regression test itself.

```sh
pnpm bench scenarios/ --no-controls   # the scenarios alone
pnpm bench scenarios/ '@control'      # the controls alone
pnpm bench scenarios/crowd            # a scenario beside its controls
```

| Scenario     | Size               | What a frame does                                                                              |
| ------------ | ------------------ | ---------------------------------------------------------------------------------------------- |
| Movement     | 512 entities       | Every entity gets a new velocity, position and transform                                       |
| Actor parts  | 64 actors          | Every actor moves, its 7 parts follow it and its bounds are fitted around them                 |
| Crowd        | 512 agents         | Flags change on a few agents, every agent moves, three walks pick agents by a flag             |
| Agent states | 512 agents         | State tags, a selection tag and a relation change, then walks count who is in which state      |
| Particles    | 240 alive          | 16 born, 16 destroyed, a data trait comes and goes on 8, every particle moves                  |
| Tweens       | 512 elements       | 32 data traits start and 32 finish, four walks advance the 256 running, every element is drawn |
| Unit lookup  | 512 units          | 128 hits looked up by entity, 2 writes, 1 trait added or removed                               |
| Scene graph  | 512 nodes          | A few nodes change and their totals pass down a hierarchy                                      |
| Squads       | 512 units          | 16 units change squad, every unit steers by its squad and each squad resupplies its members    |
| Inventory    | 512 items          | 16 items change owner, 8 are replaced, a chest of 16 is replaced and 8 owners are listed       |
| Ownership    | 512 items          | The owner of 128 items and the items of 4 owners looked up, 2 writes, 1 item changes owner     |
| Flock        | 512 boids          | Every boid gets its neighbors, 8 or 32 links change, three walks read them and one moves       |
| Card table   | 512 cards          | Cards are dragged, reordered, changed and replaced, every hand lays out its 8 cards            |
| Skirmish     | About 410 entities | Enemies chase and avoid, players shoot, 8 entities spawn and 8 are destroyed                   |
| Sandbox      | 512 entities       | 36 characters move among 459 blocks, 4 blocks are replaced, a player changes items             |
| Cold UI      | 512 files          | 4 files are edited, the selection moves, 16 files sync and a list of rows listens to all of it |
| N-body       | 2,000 bodies       | Every body reads every other body, four million pairs, in a world churned beforehand           |
| Dungeon      | 512 entities       | 20 kinds move, sync and draw, a tag changes on 16, 1 is replaced and 32 are read by entity     |
| Neighbors    | 512 particles      | Particles are grouped by cell and each reads about 50 neighbors by entity                      |

N-body is the large one. It is bulk numeric data of the kind an app usually keeps out of the world, and it is here to show what each design does when one does not. Its group carries the `@large` tag. Read its result as the case where layout matters, and do not take it as the common one. Its world is churned before the bodies are spawned: 6,000 entities are spawned and 4,000 of them destroyed in no order. A steady scenario should be steady after the app has run for a while. Spawned in id order and measured at once, every design reads its data front to back and the layouts cannot be told apart.

Neighbors is the gas of a particle simulation. Each particle reads about 50 others by entity, scattered by id but close in time, and writes its own state. Its rows compare `entity.get` and `world.get` with a reused record against `view.get`.

A scenario imports its traits from its own `traits.ts`, as an app does. V8 treats a trait declared at the top of the file that reads it as a constant and inlines reads through it, which an imported trait never gets.

## App profiles

An app is a simulation, which walks its world every frame, and often a front end that projects it. Four dimensions describe one. The first three each ask how much there is and how often it changes.

| Dimension      | How much                                    | How it changes                                                |
| -------------- | ------------------------------------------- | ------------------------------------------------------------- |
| **Data**       | Light or heavy, by the fields of an entity  | Cold or hot, by the share of entities written each frame      |
| **Traits**     | Uniform or varied, by the sets of traits    | Steady or dynamic, by spawns, destroys, adds and removes      |
| **Links**      | None, one parent or many, by links per node | Fixed or rewired                                              |
| **Projection** | Headless, polled or reactive                | A polled front end walks the world and a reactive one is told |

Fragmentation is not a dimension. It is what an engine makes of varied traits and links, so the benches measure it. The storage of a trait is not one either. Koota picks it from how the traits behave, so a scenario sets the behavior and never the storage. How a link is written is not one either. It can be a relation or a plain field, and the plain field is the control.

This is a profile to describe an app with and not a grid to fill. These are the example apps, read from source. An entity counts as heavy above 10 fields.

| App             | Data        | Traits           | Links                               | Projection |
| --------------- | ----------- | ---------------- | ----------------------------------- | ---------- |
| N-body          | Light, hot  | Uniform, steady  | None                                | Polled     |
| Boids           | Light, hot  | Uniform, steady  | Up to 7 each, rewired a few a frame | Polled     |
| Party particles | Heavy, hot  | Uniform, dynamic | None                                | Polled     |
| React 120       | Heavy, hot  | Uniform, steady  | None                                | Reactive   |
| Cards           | Heavy, hot  | Uniform, steady  | One parent in order, mostly fixed   | Reactive   |
| Revade          | Heavy, hot  | Varied, dynamic  | One target, rewired by spawns       | Reactive   |
| Minecraft-like  | Heavy, cold | Varied, dynamic  | Several kinds of one, mostly fixed  | Reactive   |

Every example also runs headless. The reactive ones use hooks for what exists and what it is, and still copy positions with a walk each frame.

## What each scenario covers

The counts are per frame at the app size, taken from the running benches.

| Scenario     | Data        | Traits          | Links                | What it loads                                                             |
| ------------ | ----------- | --------------- | -------------------- | ------------------------------------------------------------------------- |
| Movement     | Light, hot  | Steady          | None                 | Three walks over every row, one of them into objects                      |
| Particles    | Light, hot  | Dynamic         | None                 | 16 spawns, 16 destroys and a data trait on and off 8 live rows            |
| Agent states | Light, cold | Dynamic         | One target, rewired  | 80 tags and 32 targets change, then walks pick by them                    |
| Unit lookup  | Light, cold | Steady          | None                 | 406 reads by entity and no walk                                           |
| Actor parts  | Light, hot  | Steady          | One parent, fixed    | 448 reads of a target and 64 queries of 7 sources each                    |
| Squads       | Light, hot  | Steady          | One parent, rewired  | 16 targets change under 32 queries that are read every frame              |
| Inventory    | Light, cold | Dynamic         | One parent, rewired  | 16 targets change, 8 items respawn and a target takes 16 along            |
| Ownership    | Light, cold | Steady          | One parent, fixed    | 128 lookups of a target and 4 lists of sources                            |
| Flock        | Light, hot  | Steady          | 6 each, rewired      | 3,072 links compared, 8 or 32 of them changed and all read 3 times        |
| Card table   | Heavy, hot  | Dynamic         | One parent, in order | The same app headless, polled and reactive                                |
| Skirmish     | Heavy, hot  | Varied, dynamic | One target, rewired  | 8 spawned, 8 destroyed and 6 links under 9 walks that also read by entity |
| Sandbox      | Heavy, cold | Varied, dynamic | Five kinds of one    | 500 reads by entity, a state machine, small queries, 4 blocks replaced    |
| Cold UI      | Light, cold | Steady          | None                 | 4,096 listeners held, of which 27 hear of a change                        |

### What each difference means

A scenario on its own says that something got slower. Two of its groups that differ in one thing say what. Every row here changes one thing, except that a plain field also changes how the frame finds its entities, so a link is compared with what an app would write without it.

| Axis                       | Compare                                                                         | Frame time, 512 entities |
| -------------------------- | ------------------------------------------------------------------------------- | ------------------------ |
| Data, light to heavy       | Particles heavy with particles                                                  | 1.2x                     |
| Data, cold to hot          | Movement one kind with 1 in 16 moves                                            | 6x                       |
| Traits, uniform to varied  | 12 kinds with one kind, or with the plain group of agent states and unit lookup | 1.0x to 1.4x             |
| Traits, steady to dynamic  | Particles with particles steady                                                 | 5x                       |
| Links, none to one or many | Relation with field, or with list in flock                                      | 0.7x to 2.5x             |
| Links, fixed to rewired    | Flock scattered with flock settled                                              | 1.3x                     |
| Projection, hot            | Polled and reactive with headless in card table                                 | 1.5x and 4x              |
| Projection, cold           | Reactive with headless in cold UI                                               | 8x                       |

Unit lookup is expected to stay at 1.0x with 12 kinds, since a lookup by entity does not notice fragmentation. One link and many are not compared with each other, only each with its control.

Crowd, tweens and the static flags of dungeon depend on the storage Koota picks by itself. Their warm up ends before Koota has picked, at both sizes, so the pick itself is part of what is measured. A `frame` bench makes the move within its first hundred frames and runs in the new layout from then on. A part that only walks, such as `draw all`, changes no trait and stays in the layout the warm up left. Crowd and tweens carry pinned controls that show whether the pick is good. The scenario should stay level with the faster pin, which is entity ids in both. If both pins move with it, the pick is not the cause. At 512 entities crowd is level and tweens takes 1.1 times as long as the faster pin, while tables take about 4.5 and 1.7 times. At 16,384 tweens takes 1.3 to 1.7 times as long as the faster pin, which is open.

Projection has two scenarios with one job each. Card table mounts and unmounts while the world is hot, so it loads subscribing. Cold UI holds its subscriptions and changes little, so it loads telling the few that hear. Skirmish and sandbox run headless. Change tracking is loaded by scene graph alone.

At 16,384 files cold UI takes 33 times as long reactive as headless. A listener that hears of a change costs about 150 ns at 512 files and about 440 ns at 16,384, which is open.

[`benches/native`](../native/README.md) runs movement, actor parts, squads, inventory and ownership in Flecs and Bevy.

The rest are kept for one property each:

- **Scene graph:** sparse updates through a deep tree. It writes 5% of its nodes, finds them by change tracking and follows a relation through several levels.
- **N-body:** bulk numeric data.
- **Crowd:** many flags on entities with data. Koota moves such flags to sparse storage by itself, so its agents share one archetype.
- **Dungeon:** a realistic level of about 20 archetypes, mixing plain fields, tuples and objects.
- **Tweens:** short lived data.
- **Neighbors:** scattered reads by entity.

Each example app has a scenario of its shape:

| App             | Scenario   | What differs                                             |
| --------------- | ---------- | -------------------------------------------------------- |
| N-body          | N-body     |                                                          |
| Boids           | Flock      | The search for neighbors is left out                     |
| Party particles | Particles  | Light entities, where the app's hold more than 10 fields |
| React 120       | Card table | Comparing every pair of balls is the work of N-body      |
| Cards           | Card table | A table of hands where the app has one                   |
| Revade          | Skirmish   | More enemies, and the search for neighbors is left out   |
| Minecraft-like  | Sandbox    | More players and pigs                                    |

Skirmish and sandbox leave out the reactive front ends of their apps. A plain app with Koota as its state, which is cold and reactive, is the shape of cold UI.

The reactive front ends stand in for a framework with plain objects. `integrations` measures React itself. Relations that store data and `Or`, `Added` and `Removed` queries are only in the benches of `api`, which make one call at a time. No bench covers `defer`.

To see what a change to Koota affects, name a run of every scenario before it and compare after it.

```sh
pnpm bench scenarios/ -n before
pnpm bench baseline before
pnpm bench scenarios/ -n after
pnpm bench compare after
```

## What each storage is expected to do

A trait starts in a table. Koota moves it to entity ids when it keeps coming and going or splits the entities into many small tables. The two storages make opposite trades, and each scenario is here to hold one of the expectations below to a number.

| A trait that is               | In a table                                                             | By entity id                                                        |
| ----------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Held for life and walked      | Rows of one archetype sit side by side and a walk reads them in order  | A walk follows entity ids, which scatter as the world churns        |
| Read by entity                | One lookup of the row, then the value                                  | One lookup by id                                                    |
| Added or removed              | The row moves, which copies every value the entity holds               | A bit flips and nothing moves. A mark flips too if walks pick by it |
| Used to pick a walk           | Only the rows that match are visited                                   | Only the rows marked for it are visited, one bit per row            |
| One of many independent flags | Each combination is its own archetype, so walks cross hundreds of them | The entities stay in one archetype                                  |

What follows from the trades:

1. **Steady data belongs in tables.** N-body, the walks of every scenario and unit lookup hold this.
2. **A query costs nothing until somebody reads it.** A change tells only the queries a hook watches. The transitions bench holds this: adding a tag costs the same with nine queries over it as with none.
3. **A tag on an entity without data is cheap either way.** Its row has nothing to copy. Agent states has the shape.
4. **A trait that comes and goes on an entity with data belongs by entity id.** In a table each change copies the entity's values. Koota moves it there by itself. Particles holds this for one trait and crowd for ten.
5. **Many independent flags on entities with data must not stay in tables.** There, crowd would pay a row move per flag and a walk across hundreds of archetypes. Koota moves them by itself, and crowd guards that.
6. **A walk picked by a flag stored by entity id visits only the rows that hold it.** Each archetype marks those rows, one bit each, and the walk reads the set bits. Crowd's flagged walks hold this. Keeping the marks adds about 5 ns to a flag change.
7. **Data that comes and goes on a few entities belongs by entity id.** Tweens is built for this: short lived data, held by one element in eight, on elements that carry eleven other values. A walk over a tween and the table trait it drives visits the marked rows and finds the tween by entity.

## Results

These were measured before Koota moved traits that come and go to sparse storage by itself. The undeclared rows of crowd and tweens no longer describe it, and the groups behind the declared rows are gone.

Measured on 2026-11-30 against canary, which stores every trait by entity id and keeps a list per query. Times are per frame, and the ratio is this tree over canary.

| Scenario                      | Canary         | This tree | Ratio          | Expectation |
| ----------------------------- | -------------- | --------- | -------------- | ----------- |
| N-body, `each`                | 7.3 to 11.2 ms | 5.8 ms    | 0.52x to 0.80x | 1           |
| N-body, `getPages`            | 4.24 ms        | 4.22 ms   | 0.99x          | 1           |
| Unit lookup                   | 2.23 us        | 1.94 us   | 0.87x          | 1           |
| Scene graph                   | 2.94 us        | 3.33 us   | 1.13x          | 1           |
| Add a tag, 9 unread queries   | 381 us         | 244 us    | 0.64x          | 2           |
| Add a tag, 9 watched queries  | 433 us         | 531 us    | 1.23x          | 2           |
| Agent states                  | 5.22 us        | 4.53 us   | 0.87x          | 3           |
| Agent states, tags declared   | 5.23 us        | 3.96 us   | 0.76x          | 3           |
| Particles                     | 4.65 us        | 3.41 us   | 0.73x          | 4           |
| Particles, heat declared      | 4.60 us        | 2.94 us   | 0.64x          | 4           |
| Crowd                         | 4.55 us        | 19.05 us  | 4.19x          | 5           |
| Crowd, tags declared          | 4.73 us        | 4.04 us   | 0.85x          | 5           |
| Crowd declared, flag changes  | 2.64 us        | 2.10 us   | 0.80x          | 6           |
| Crowd declared, flagged walks | 1.21 us        | 1.34 us   | 1.10x          | 6           |
| Tweens                        | 5.95 us        | 9.29 us   | 1.56x          | 7           |
| Tweens, tweens declared       | 5.99 us        | 5.25 us   | 0.88x          | 7           |

Notes on the rows that are not wins:

- **Scene graph** is relation work, which this tree has not touched. It measures the same before and after the query rework.
- **Add a tag** starts 150 us behind on its own, since the tag is in a table and adding it moves a row. The watched queries themselves cost no more than on canary.
- **Crowd undeclared** spends 37% of its frame moving rows and 18% laying out runs across 384 archetypes. A cached entity list per query was measured as the remedy and is slower than the runs, so the remedy is the declaration.
- **Flagged walks** were 2.31x canary while every row was tested through its entity's mask, about 1 ns a row whether it matched or not. With marks a walk costs about 40 ns plus 0.7 ns a match, against canary's 15 ns plus 0.8 ns.
- **Tweens** undeclared pays about 90 ns for each start and finish, against 30 ns declared. Declared, it was 8.93 us while its walks tested all 512 rows to call back 64, and is 5.84 us with marks.
- **Agent states** undeclared is 4.53 us where it was 4.15 us before every query went through marks. Its tags are table tags, so each change moves a row, and its third walk asks about a relation, which is therefore marked. A row move carries marks only when its archetype has some set. These archetypes do, since a few agents in each hold the relation. An archetype whose entities hold no marked trait pays nothing.
- **N-body on canary** lands on one of two times from run to run, which is the scatter its walk by entity id is exposed to after churn. This tree measures 5.8 ms every time.

## Walks against a loop written by hand

Measured on 2026-12-04. Each walk is held against the same work written as a loop over plain arrays kept outside the world. Movement multiplies by the frame's step, as an app would. `eachRow` was a walk that handed a callback the columns and a row. It has since been removed, and `query.tables()` hands out the same columns.

| Movement, ns per entity                                | 512 entities | 16,384 entities |
| ------------------------------------------------------ | ------------ | --------------- |
| Loop by hand                                           | 0.60         | 0.58            |
| `eachRow`, step read from an object                    | 0.64         | 0.60            |
| `each` with `R(Velocity, Global(Time))`                | 0.86         | 0.84            |
| `each` with `Global(Time)`                             | 0.94         | 0.97            |
| `each`, step in a `const` the callback closes over     | 2.74         | 2.83            |
| `eachRow`, step in a `const` the callback closes over  | 2.83         | 2.86            |
| `each` with `Global(Time)`, velocity has a change hook | 2.98         | 3.10            |
| The same with `R(Velocity, Global(Time))`              | 0.90         | 0.86            |

| N-body, ns per pair, measured on 2026-12-05                        | 2,000 bodies |
| ------------------------------------------------------------------ | ------------ |
| Loop by hand, sum kept in two locals                               | 0.97         |
| `eachRow`, inner callback declared once, sum kept in an object     | 1.00         |
| `each`, the same                                                   | 0.99         |
| `eachRow`, inner callback made per body, sum added into the column | 1.22         |
| `each`, inner callback made per body, sum added through the cursor | 1.44         |
| `each`, inner callback made per body, sum kept in a `const` object | 3.1 to 3.6   |

- **A nested walk is level with the loop by hand once its inner callback is declared once and its sum is kept in an object.** The outer callback hands the inner one its row through an object too. An inner callback made per row reads its row from its scope, and a sum kept in a variable it writes is boxed for every pair.
- **`each` costs about 0.25 ns an entity more**, for the entity, the index and the place of each cursor.
- **A callback that closes over a `const` takes close to five times as long as the loop by hand.** `Global` hands `each` the value as an argument instead. These measurements used an `eachRow` callback declared once that read the step from an object. Column walks now also accept `R(Global(Time))`.
- **A term that can be written is checked on every row once its trait has a change hook.** `R` leaves the check out.

The scenarios mark what they only read with `R`. None of them had a change hook or a closed over constant, so their times moved by a few percent at most. N-body carries the loop by hand as its floor, and its frame went from 5.8 to 4.0 ms with `each` and from 5.1 to 4.2 ms with `eachRow` when its walks took this form.
