# The app the scenarios assume

A design choice is judged first by what it does for an app of this shape. The assumptions come from a survey of 36 public repositories that use Koota.

## Assumptions

1. **Tens of traits.** About 15 is typical.
2. **Small traits.** Two fields is typical, and about a quarter hold one object such as a mesh.
3. **Composition.** An entity is spawned with about three traits and gains a few more while it lives.
4. **Hundreds of entities.** Above 1,000 is rare. Bulk numeric data usually lives outside the world.
5. **Many systems, each reading a few traits.** A system usually writes to what it reads.
6. **Adds and removes come in bursts.** Flags are the exception and change steadily on a few entities.
7. **Reads by entity are at least as common as walks.** UI, events, relations and hooks read one entity at a time.
8. **Queries are written inline** and called every frame or every render.
9. **No annotations.** Users give no hints about how a trait is stored or used, so the default must be fast.

At this size memory layout matters little. A frame pays for the fixed cost of each call: an inline query, the start of a walk, one flag change, one `get`, `set` or `has`, a hook firing.

## Scenarios

Each scenario has the size of the common app and runs as an app would write it. `--size large` runs them at 16,384 entities.

| Scenario     | Tags               | Size          | What a frame does                                                         |
| ------------ | ------------------ | ------------- | ------------------------------------------------------------------------- |
| Unit lookup  | `@cold` `@steady`  | 512 units     | Hits looked up by entity, a few writes, one trait added or removed        |
| Agent states | `@cold` `@dynamic` | 512 agents    | State tags and a relation change, then walks count who is in which state  |
| Particles    | `@hot` `@dynamic`  | 240 alive     | Particles are born and destroyed, a data trait comes and goes, all move   |
| Tweens       | `@dynamic`         | 512 elements  | Short lived data traits start, advance and finish, every element is drawn |
| Crowd        | `@fragmented`      | 512 agents    | Many independent flags change, every agent moves, walks pick by a flag    |
| Scene graph  | `@hot` `@steady`   | 512 nodes     | A few nodes change and their totals pass down a hierarchy                 |
| N-body       | `@hot` `@steady`   | 512 bodies    | Every body reads every other body, in a world churned beforehand          |
| Neighbors    | `@hot` `@steady`   | 512 particles | Particles are grouped by cell and each reads its neighbors by entity      |

N-body is bulk numeric data of the kind an app usually keeps out of the world. Its large run stops at 2,048 bodies, since the pairs grow with the square, and is the case where layout matters.

Neighbors is the gas of a particle simulation. Each particle reads about 50 others through `get`, scattered by id but close in time, and writes its own state. Its rows compare `entity.get`, `world.get` and `view.get` with a reused record.

A scenario imports its traits from its own `traits.ts`, as an app does. V8 treats a trait declared at the top of the file that reads it as a constant and inlines reads through it, which an imported trait never gets.

Run a scenario by its own tag, such as `pnpm bench "@crowd"`.
