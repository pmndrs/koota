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
10. **No annotations.** Users give no hints about how a trait is stored or used, so the default must already be fast.

## What follows for performance

At this size memory layout matters little, since a few hundred entities fit in the first-level cache however they are arranged. What a frame pays for is the fixed cost of each call:

- an inline query and the start of a walk
- one flag added or removed
- one `get`, `set` or `has`
- a hook or subscription firing
- reading or writing an object-valued trait
- creating a world

Cost per entity inside a long walk is the minority case. It still matters for the rare large app.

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

Each scenario has the size of the common app, except one that breaks the assumptions on purpose. Every scenario runs as an app would write it, as assumption 10 says.

| Scenario     | Size         | What a frame does                                                                              |
| ------------ | ------------ | ---------------------------------------------------------------------------------------------- |
| Crowd        | 512 agents   | Flags change on a few agents, every agent moves, three walks pick agents by a flag             |
| Agent states | 512 agents   | State tags, a selection tag and a relation change, then walks count who is in which state      |
| Particles    | 240 alive    | 16 born, 16 destroyed, a data trait comes and goes on 8, every particle moves                  |
| Tweens       | 512 elements | 32 data traits start and 32 finish, four walks advance the 256 running, every element is drawn |
| Unit lookup  | 512 units    | 128 hits looked up by entity, 2 writes, 1 trait added or removed                               |
| Scene graph  | 512 nodes    | A few nodes change and their totals pass down a hierarchy                                      |
| N-body       | 2,000 bodies | Every body reads every other body, four million pairs, in a world churned beforehand           |

N-body is the large one. It is bulk numeric data of the kind an app usually keeps out of the world, and it is here to show what a design does when one does not. Its group carries the `@large` tag. Read its result as the case where layout matters, and do not take it as the common one. Its world is churned before the bodies are spawned: 6,000 entities are spawned and 4,000 of them destroyed in no order. A steady scenario should be steady after the app has run for a while. Spawned in id order and measured at once, every design reads its data front to back and the layouts cannot be told apart.

## What each scenario stresses

A scenario is named by how often its data is written and how often its entities change which traits they hold. Its group carries the tags.

| Scenario     | Tags               | Stresses                                                               |
| ------------ | ------------------ | ---------------------------------------------------------------------- |
| N-body       | `@hot` `@steady`   | Cost per entity in a long walk, after ids have scattered               |
| Scene graph  | `@hot` `@steady`   | Relation reads and writes passed down a hierarchy                      |
| Unit lookup  | `@cold` `@steady`  | `get`, `set` and `has` by entity                                       |
| Agent states | `@cold` `@dynamic` | Tags and a relation added and removed, walks picked by a tag           |
| Particles    | `@hot` `@dynamic`  | Spawn, destroy and a data trait that comes and goes on a moving entity |
| Tweens       | `@dynamic`         | Short lived data traits on entities that carry other data              |
| Crowd        | `@fragmented`      | Many independent tags on entities that carry data                      |

Run one with its own tag, such as `pnpm bench "@crowd"`, or several at once, such as `pnpm bench "@crowd @tweens @particles"`.
