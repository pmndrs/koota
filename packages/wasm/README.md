# @koota/wasm

An experiment in Wasm-first development for Koota. Rust files sit next to TS files, are imported from TS with types, and run as systems over the same world. Nothing here is published or stable.

## What it does

- **Number and bool trait data lives in one Wasm memory.** A hook in the core lets this package allocate each field's column as a typed array view into that memory. Koota's API, queries, relations and tracking are unchanged and still run in TS.
- **Rust files are modules.** `import { Position } from './traits.rs'` gives a normal Koota trait. `import { integrate } from './flock.rs'` gives a system you call with a world.
- **The plugin owns the Rust build.** There is no `Cargo.toml` to maintain. Every `.rs` file in the app compiles into one module that imports only its memory.
- **Rust edits hot reload.** The memory outlives the module, so saving a system swaps the code and keeps the running world. New systems and traits arrive the same way. Changing or removing one the page already uses reloads it.

## Setup

Requires Rust with the `wasm32-unknown-unknown` target. The workspace typecheck and Wasm tests each generate the test world's TypeScript declarations.

```sh
rustup target add wasm32-unknown-unknown
pnpm install
pnpm --filter @koota/wasm test run
pnpm examples wasm-boids
```

The other examples are `wasm-n-body`, `wasm-n-body-react`, `wasm-react-120` and `wasm-revade`. Add `--headless` to run a simulation without a browser. The React N-body frontend shares the simulation in `wasm-n-body`.

Rust data traits use Koota's dense archetype tables. Use `each` for ordinary systems or `tables()` to work directly on columns. In TypeScript `table.columns` holds the columns in selection order, or those of the one trait selected.

```ts
for (const { table } of world.query(Position, Velocity).tables()) {
  const [position, velocity] = table.columns
  for (let row = 0; row < table.count; row++) {
    position.x[row] += velocity.x[row] * delta
    position.y[row] += velocity.y[row] * delta
  }
}
```

The same row in `archetype.entities` holds the entity handle. Reacquire tables after structural changes, since moving or adding an entity can replace a column. Use `world.defer` to queue structural changes while walking columns. Direct writes in TypeScript bypass change events.

```ts
// vite.config.ts
import { kootaWorld } from '@koota/wasm/vite'

export default defineConfig({ plugins: [kootaWorld()] })
```

```jsonc
// tsconfig.json
{
  // The build writes .world/tsconfig.json, which tells TS where the declarations of Rust files are.
  "extends": ["@config/typescript/base.json", "./.world/tsconfig.json"],
  "include": ["src"],
}
```

For Node, `tsx --import @koota/wasm/register src/main.ts` builds the world and resolves `.rs` imports. `koota-world` builds it once, for type checks and CI.

Optional settings go in `world.config.ts`:

- `source`: directories scanned for Rust. A list when a library package brings its own.
- `memory`: bytes reserved for the world, fixed at start. Defaults to 64 MiB.
- `numbers`: `'f64'` puts number fields of traits declared in TS in Wasm memory. They stay in JS arrays by default.
- `dependencies`: crates the Rust files may use, as Cargo would list them. They must build without std.
- `toolchain`: the Rust toolchain to build with.
- `stack` and `features`.

## Writing Rust

```rust
// src/boids/traits.rs
use koota::prelude::*;

#[derive(Trait)]
pub struct Position { pub x: f32, pub y: f32 }

#[derive(Trait)]
pub struct Velocity { pub x: f32, pub y: f32 }

#[derive(Trait)]
pub struct Time { pub delta: f32 }
```

```rust
// src/boids/flock.rs
use koota::prelude::*;
use super::traits::{Position, Time, Velocity};

#[system]
pub fn integrate(mut boids: Query<(&mut Position, &Velocity)>, time: &Time) {
    boids.each(|(position, velocity)| {
        position.x += velocity.x * time.delta;
        position.y += velocity.y * time.delta;
    });
}
```

Systems accept these parameters.

- `Query<(terms), filters>`. Terms are `&Trait`, `&mut Trait` and `Entity`. Filters are `With<Trait>` and `Not<Trait>`.
- `Lookup<(terms), filters>`, a query that can also reach one entity by its handle with `get(entity)` and `update(entity, |values| ..)`. A handle that outlived its entity finds nothing.
- `&Trait` or `&mut Trait`, a trait on the world itself.
- `Commands`, which records structural changes for TS to apply after the systems return: `spawn((A { .. }, B { .. }))`, `insert(entity, A { .. })`, `add::<A>(entity)`, `remove::<A>(entity)` and `destroy(entity)`.
- `Shared<T>`, a block of world memory for a data structure that systems rebuild. See below.

A system may not reach the same trait mutably through two parameters, or twice in one query. The build rejects it unless `With` and `Not` make the queries disjoint.

`each` copies an entity's values in and stores written terms back. Use `tables()` to access slices of the occupied rows directly. Fields are numbers, `bool`, `Entity`, or fixed arrays of numbers or bools, which map to Koota tuple fields. A field starts at zero or `false` unless it carries a default, which TS and Rust then share.

```rust
#[derive(Trait)]
pub struct Transform {
    pub position: [f32; 3],
    #[default([0.0, 0.0, 0.0, 1.0])]
    pub quaternion: [f32; 4],
    #[default(true)]
    pub visible: bool,
}
```

A `bool` takes one byte per entity, 0 or 1. Koota's API reads and writes it as `true` and `false`. The plugin exposes booleans when TypeScript indexes that column.

Field and system names become camel case in TS. The module is `no_std`, so the prelude adds `sqrt`, `floor` and friends to floats. `derive(Trait)` also makes the struct `Copy` and `Default`, so do not derive `Clone`, `Copy` or `Default` yourself. Trigonometry and the rest of libm come from a crate: add `dependencies: { libm: '0.2' }` to `world.config.ts`.

### Data structures

Rust here has no allocator, and a trait holds only numbers. A structure such as a spatial grid goes in a scratch block: memory the world owns, one block per world, zeroed at the start.

```rust
use koota::spatial::Grid;

#[derive(Scratch)]
pub struct Space {
    pub enemies: Grid<1024, 256>,
}

#[system]
pub fn index(mut enemies: Query<(Entity, &Position)>, mut space: Shared<Space>) {
    space.enemies.clear(4.0);
    enemies.each(|(entity, position)| {
        space.enemies.insert(entity, position.x, position.y, 0.0);
    });
    space.enemies.build();
}

#[system]
pub fn collide(mut bullets: Query<&Position, With<Bullet>>, space: Shared<Space>) {
    bullets.each(|position| {
        space.enemies.near(position.x, position.y, 1.0, |enemy| { /* test the distance */ });
    });
}
```

`Grid` is a uniform grid with a fixed capacity. All zero bytes must be a valid value of a scratch type, which holds for numbers, bools and arrays of them.

A panic surfaces in TS as an error with the Rust file and line, and the message when it is a literal. The module stays usable afterwards.

## Using it from TS

```ts
import { frame, script } from '@koota/wasm'
import { integrate } from './boids/flock.rs'
import { Position } from './boids/traits.rs'

const wrap = script([Position], (position) => {
  if (position.x > 100) position.x = -100 // writes straight into Wasm memory
})

export const simulate = frame(updateTime, integrate, wrap)
simulate({ world })
```

A Rust system is also a plain function of `world` or `{ world }`, so it drops into an existing schedule.

Commands apply when a run of neighbouring Rust systems returns. Put `flush` between two of them when the second has to see what the first recorded:

```ts
frame(markHits, flush, explodeTheDying, destroyTheDying)
```

### Adding systems while the app runs

Saving a new system, or a new Rust file, rebuilds the module and swaps it into the running world. Nothing reloads, because everything the page already uses is unchanged. What happens next is up to the TS module that starts using the system:

- In a React app, registering it from a component is an ordinary Fast Refresh.
- A module that builds a frame can accept its own updates, so editing the list swaps it into every place that already holds the frame:

```ts
export const simulate = frame(updateTime, integrate, wrap)

if (import.meta.hot) {
  import.meta.hot.accept((next) => {
    if (next) simulate.adopt(next.simulate)
  })
}
```

- Any other module follows Vite's usual rules, which reload the page when nothing accepts the update.

## How it works

1. `#[derive(Trait)]` and `#[system]` each write a line of JSON into a `koota.schema` custom section of the module. The compiler is the only source of truth for layouts and signatures.
2. The build generates a crate under `.world/` that mounts the source tree as modules and runs cargo. It rejects a module that imports anything but `env.memory`, whose stack and statics would reach world data, or whose systems alias a mutable column.
3. From the schema it writes, per Rust file, a JS module (`.world/gen`) and a declaration file (`.world/types`), plus the `.wasm` file itself, named after a hash of its contents, and one module that loads it, the loader. A browser compiles the file while it downloads and Node reads it from disk. That module waits at its top level, so anything that imports a Rust file runs with the Wasm ready. `vite build` emits the `.wasm` as an asset like any other. Every trait and system carries a signature of its layout or parameters, in its generated module and in the loader. The runtime accepts a rebuilt module when everything the page has defined is still there with the same signature, and a generated module left over from another build refuses to run.
4. Each system receives the count and column addresses of each matching table. The runtime reuses the descriptors while the tables keep their rows. Only an `Entity` term needs a list of handles, and only a `Lookup` needs a handle index.
5. After the call, written traits are reported to Changed queries and subscribers, then recorded commands run.
6. A world returns its columns and tables to the heap when it is destroyed or reset. Do not keep a store's columns past either.

## Not built

- The query engine, relations and tracking are still TS. Rust cannot read or write a relation, so a reference to another entity is an `Entity` field. Wasm has no clock and no events, so the host writes the time and input into traits.
- Strings and objects stay in JS arrays, and so do booleans of traits declared in TS.
- Rust systems publish writes for every matching entity with a watched mutable trait, even if a particular value stayed the same.
- Memory does not grow. No threads, no snapshots, no layout migration on reload.
- Panic messages that are formatted, such as an index out of bounds, report their location without the text.
- C++ and Zig, the TS to Rust promote step and WebGPU are untouched.

## Rust core

`crates/kernel` is a separate Rust engine used for the comparison. The Vite plugin above runs Rust systems on the TypeScript engine. Both use the same table iteration pattern.

- A dense table holds the entities with one set of table traits. Each numeric field has a column. A structural change copies shared fields to the destination table and fills the vacated row with the last row.
- `trait().setStorage('sparse')` keeps a tag out of the table key. The simulations use this for independent random tags and for the central mass. The prototype supports explicit storage choices and does not automatically move traits between storage types.
- A query binds the tables it matches, including new ones. `tables()` returns the same entries as Koota's, with live columns. Use `each()` for sparse filters or tracking queries. Request `Self` or `Index` wherever the callback needs that argument.
- `Added` and `Changed` read event stamps. Each reader keeps its own history and can skip unchanged blocks of entity IDs.
- Spawns reserve a handle immediately. Spawns, adds, removes and destroys inside `each()` or `world.defer()` apply in order at the end of the outermost scope. Destroyed IDs can be reused with a new generation.
- The binding supports numeric schemas, tags, world traits, `Not`, `Or`, `select` and subscriptions. It omits broader canary features such as relations and identifiers.

`src/kernel/control.ts` implements the table layout and entry points in TypeScript. Both engines use the same TypeScript binding. `src/kernel/sims.ts` runs the same systems on canary, the Rust kernel and the control. `crates/kernel/src/sims.rs` runs the two simulations entirely in Rust. The tests compare their seeded checksums.

```sh
pnpm --filter @koota/wasm kernel
pnpm bench "rust-core" --blocks 8 --no-save
```

### Comparison with canary

See [the benchmark report](../../benches/investigations/rust-core.md) for the current results, workload settings and checksums.

### Earlier results on the page-based engine

Labs, 8 blocks, Node 24 on Apple silicon, assertions off. Times in µs, with the ratio to Koota. All three engines do the bookkeeping listed above.

| Workload                                | Koota | TS control, TS code | Rust core, TS code | Rust core, Rust systems |
| --------------------------------------- | ----: | ------------------: | -----------------: | ----------------------: |
| add-remove, 40k bodies, one frame       |   914 |          473 (0.52) |         422 (0.46) |              325 (0.36) |
| n-body, 1k bodies, one frame            |  3128 |         3006 (0.96) |        2983 (0.95) |             2420 (0.77) |
| spawn with 5 traits then destroy, 10k   |  2665 |         1401 (0.53) |        1079 (0.40) |                         |
| spawn with values then destroy, 10k     |  1389 |          891 (0.64) |         708 (0.51) |                         |
| add then remove a tag, 10k              |   517 |          312 (0.60) |         248 (0.48) |                         |
| `has`, 10k                              |  39.1 |         23.7 (0.61) |        23.6 (0.60) |                         |
| `get`, 10k                              |  84.6 |         49.5 (0.58) |        48.2 (0.57) |                         |
| `set`, 10k                              |  44.3 |         42.5 (0.96) |        43.9 (0.99) |                         |
| `each` over 2 traits, 10k               |  24.7 |         11.5 (0.47) |        11.9 (0.48) |                         |
| spawn 1k, read from `Added`, destroy    |   184 |          109 (0.59) |          73 (0.40) |                         |
| replace every entity inside a walk, 10k |  1351 |          798 (0.59) |         535 (0.40) |                         |

Labs flagged the control's last row, where three of eight blocks ran the bench function in the interpreter.

### Observations from the earlier comparison

- **The layout carries most of it, in TS.** With Koota's bookkeeping in place the control still runs the structural rows in 0.53 to 0.64 of Koota's time and a walk in 0.47.
- **Rust adds 1.25 to 1.5 times on structural changes.** That is the control's time over the core's on the spawn, destroy, add, remove and tracking rows. On the add-remove frame it is 1.12.
- **Reads owe nothing to Rust.** `has`, `get`, `set` and `each` never enter the module. They run the same TS on either engine and measure the same.
- **The bookkeeping costs TS more than Rust.** Before the engines had worlds, the extra mask words and the retained ring, the control ran spawn and destroy in 0.38 of Koota's time and the core in 0.30. `set` lost its lead entirely: finding the world and advancing a version in memory cost what the leaner storage saved.
- **V8's inlining budget is a large part of the TS engine's cost.** Built without the inlining plugin the control took about 410 µs on the tag row, against 312 with it.
- **Not garbage collection.** Collection is about 3% of Koota's time on `get`, under 2% on every other row, and zero on rows the core wins by half.
- **Not SIMD in the engine.** The compiled spawn, add, remove and destroy hold no SIMD instructions. In the Rust systems, auto vectorization is worth about 12% of the n-body frame and nothing in add-remove.
- **Rust systems win by staying inside the module.** They make no call across the boundary per entity and use no cursor objects.

### Earlier storage experiments

Two changes to `packages/core` carry the layout over to Koota, to see how close the real engine gets. Both keep the page objects Koota hands out, as views of the new buffers, so nothing else in the core changed and its tests pass with either on.

- **Membership pages in one buffer.** Enabled in that experiment. `has`, `get`, add, remove and the query match read `maskArena[instance.maskBases[page] + slot]` where they read `ctx.entityMasks[generation][page][slot]`. The buffer is a fixed 64 MiB.
- **Number columns in one buffer.** Off until `unstable_setColumnArena(bytes)` is called, before traits are defined. A trait whose fields are all numbers then keeps each page as one block, and its accessors and cursors read fields through one view at one index.

Each row is Koota's time as a multiple of the Rust core's, from Labs runs that share the Rust core row.

| Workload                             | Koota | With the masks | And the columns | The engine in TS |
| ------------------------------------ | ----: | -------------: | --------------: | ---------------: |
| add-remove, 40k bodies, one frame    |  2.17 |           2.19 |            1.55 |             1.12 |
| spawn with 5 traits then destroy     |  2.47 |           2.39 |            2.24 |             1.30 |
| spawn with values then destroy       |  1.96 |           1.89 |            1.79 |             1.26 |
| add then remove a tag                |  2.08 |           1.80 |            1.80 |             1.26 |
| `has`                                |  1.66 |           1.26 |            1.26 |             1.00 |
| `get`                                |  1.76 |           1.53 |            1.17 |             1.03 |
| `set`                                |  1.01 |           1.05 |            1.01 |             0.97 |
| `each` over 2 traits                 |  2.08 |           2.12 |            1.19 |             0.97 |
| spawn 1k, read from `Added`, destroy |  2.51 |           2.55 |            2.66 |             1.49 |
| replace every entity inside a walk   |  2.53 |           2.44 |            2.35 |             1.49 |

The last column is the control engine, which is where a rewrite of all of Koota's engine state onto this layout would land, short of the features the control lacks.

- **Reads get within a fifth of the Rust core.** They run no Rust on either side, so the rest is Koota's own entry code.
- **Structural changes do not.** Koota's profile for a spawn and a destroy is flat. No line holds more than 4% of the time. It is spread over the entity list, the query sets, the tracker pages and the per trait bookkeeping, which are all still JS arrays and objects.
- **TS stops short of Rust even on the same layout.** A typed array access checks its index against the length, where the module's memory traps on a guard page for free. Run with `--wasm-enforce-bounds-checks`, the Rust core's spawn and destroy goes from 109 to 138 ns per entity, against 148 for the control. The same flag covers about a quarter of the gap on the tag row and two fifths on the `Added` row. The rest is what objects and JS arrays cost over raw memory, and calls V8's inlining budget leaves in place.

What made the TS side fast, and what did not:

- **One view of the whole memory, not a view per page.** A cursor that reads a `Float64Array` page costs about 3.1 ns per entity in a two trait walk, against 2.2 ns for Koota's packed JS arrays. A cursor that holds one index into a single view of the memory costs about 1.1 ns. A trait's columns follow each other in a page, so one index reaches every field.
- **No call in the walk loop.** One call there, even on a path that rarely runs, makes V8 read the view's address again for every field access, which costs about 0.8 ns per entity. So the page tables live in the module's memory and the walk reads them in place.
- **Query lists stay put during a walk.** A list that grows retires its old block until no scope is open, so a walk reads its members from one address.
- **A trait must keep fast properties.** Labs loads a bench through `tsx`, which runs esbuild with `keepNames`. That redefines `name` on the function `trait()` returns, V8 moves the function to dictionary mode, and every entity method then pays a hash lookup for `definition.uid` (`has` 1.2 to 4.5 ns). The build writes the TS files out with their types removed, and the bench imports those.

### Not built

The Rust core and TS control omit the following features.

- Relations, identifiers and state machines. Koota checks a flag for relation targets on every destroy and the kind of a trait on every add and remove.
- Subscribers on a single entity.
- Fields that are not numbers. Every field is an `f64` column, where Koota stores any value through accessors compiled per trait.
- Koota's hook timing. Koota calls a remove subscriber before the trait goes, and these engines call it once the operation is done.
- Writes held back for a `Changed` query until the entity passes the query's other terms, `Or` between tracking modifiers, ordered views, and readers that iterate a query without a callback.
- Growing memory. The module reserves 256 MiB at start.
- Koota's cache of query transitions for traits named by four or more queries.
