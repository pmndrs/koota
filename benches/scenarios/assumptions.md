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

Each scenario has the size of the common app, except one that breaks the assumptions on purpose. Every scenario runs as an app would write it, with no storage declared, as assumption 10 says. Four of them have a second group that declares storage for the traits that come and go, to show what the declaration buys or fails to buy. Those groups carry the `@declared` tag.

| Scenario     | Size         | What a frame does                                                                              |
| ------------ | ------------ | ---------------------------------------------------------------------------------------------- |
| Crowd        | 512 agents   | Flags change on a few agents, every agent moves, three walks pick agents by a flag             |
| Agent states | 512 agents   | State tags, a selection tag and a relation change, then walks count who is in which state      |
| Particles    | 240 alive    | 16 born, 16 destroyed, a data trait comes and goes on 8, every particle moves                  |
| Tweens       | 512 elements | 32 data traits start and 32 finish, four walks advance the 256 running, every element is drawn |
| Unit lookup  | 512 units    | 128 hits looked up by entity, 2 writes, 1 trait added or removed                               |
| Scene graph  | 512 nodes    | A few nodes change and their totals pass down a hierarchy                                      |
| N-body       | 2,000 bodies | Every body reads every other body, four million pairs, in a world churned beforehand           |

N-body is the large one. It is bulk numeric data of the kind an app usually keeps out of the world, and it is here to show what each design does when one does not. Its group carries the `@large` tag. Read its result as the case where layout matters, and do not take it as the common one. Its world is churned before the bodies are spawned: 6,000 entities are spawned and 4,000 of them destroyed in no order. A steady scenario should be steady after the app has run for a while. Spawned in id order and measured at once, every design reads its data front to back and the layouts cannot be told apart.

## What each storage is expected to do

A trait is stored in a table unless it is declared otherwise. The two storages make opposite trades, and each scenario is here to hold one of the expectations below to a number.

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
3. **A tag on an entity without data is cheap either way.** Its row has nothing to copy. Agent states holds this: declaring gains nothing and costs nothing.
4. **A trait that comes and goes on an entity with data should be declared.** Each change otherwise copies the entity's values. Particles holds this for one trait and crowd for ten.
5. **Many independent flags on entities with data must be declared.** Undeclared, crowd is the slow case by design: it pays a row move per flag and a walk across 384 archetypes.
6. **A walk picked by a declared flag visits only the rows that hold it.** Each archetype marks those rows, one bit each, and the walk reads the set bits. Crowd's flagged walks hold this. Keeping the marks adds about 5 ns to a flag change.
7. **Data that comes and goes on a few entities should be declared.** Tweens is built for this: short lived data, held by one element in eight, on elements that carry eleven other values. A walk over a declared trait and the table trait it drives visits the marked rows and finds the declared value by entity.

## Results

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
