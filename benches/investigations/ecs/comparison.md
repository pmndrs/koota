# Koota, Bevy ECS and Flecs

This comparison runs the frames of four [application scenarios](../../scenarios/assumptions.md) on a single thread. Every engine does its ECS work in the process being timed. The frame includes updates, structural changes and writes to the simulated draw buffer. Startup, validation, serialization and process launches are outside the timer.

Koota TS has the lowest median frame time of the three on crowd and tweens at both sizes, and beats Flecs everywhere. Bevy leads particles at both sizes and unit lookup at app size. The optimizer in Koota's Vite plugin narrows all three gaps and puts Koota ahead on unit lookup at large size.

| Bevy SIMD frame time against | Koota TS, app | With plugin, app | Koota TS, large | With plugin, large |
| ---------------------------- | ------------: | ---------------: | --------------: | -----------------: |
| Unit lookup                  |        −19.3% |           −14.2% |           −2.0% |              +9.5% |
| Particles                    |        −26.9% |           −19.0% |          −18.3% |              −7.5% |

Negative values mean Bevy takes less time. [The remaining gaps](#what-is-left-of-bevys-lead) are explained below.

Most of Bevy's particle advantage was already present in scalar code. Its scalar and SIMD builds were within 3% of each other at both sizes.

## Reproduce

Use Node 24, pnpm, a native C toolchain and Rust with the `wasm32-unknown-unknown` target. The native dependencies live in this investigation's [Cargo manifest](./Cargo.toml) and lockfile.

```sh
pnpm install
rustup target add wasm32-unknown-unknown
git fetch origin canary
git worktree add --detach ../koota-base origin/feat/vite-row-optimizations
(cd ../koota-base && pnpm install)
pnpm bench:ecs --against ../koota-base
pnpm bench:ecs --against ../koota-base --size large --blocks 8
```

The checkout needs the plugin's spawn and field reader support, which is in [#485](https://github.com/pmndrs/koota/pull/485) and not in this branch, so `--against` is required. Pass one or more scenario names to limit the run, for example `pnpm bench:ecs --against ../koota-base crowd particles --blocks 14`. The harness always loads this checkout's scenarios and Rust kernel. The separate checkout supplies the compiled TypeScript engine and the Vite plugin. Full runs write raw samples, checksums and observed storage to `benches/.labs/ecs/results-{app,large}.json`. Filtered runs append the scenario names to the filename.

## What runs

- **Koota TS** uses the production build with assertions off and automatic storage. **TS table** pins the changing traits to tables before world creation. These are Shield, the four tween traits, the ten crowd tags and Heat respectively.
- **TS plugin** is Koota TS built with `koota({ optimize: true })`. The [particles](./optimized/particles.ts) frame is the same code with its spawn in an action. The [unit lookup](./optimized/unit-lookup.ts) frame reads units with plain `entity.get` in a system, where Koota TS uses a view. The plugin has nothing to convert in tweens and crowd.
- **Koota Rust** runs the systems and the experimental Koota kernel in Wasm. It makes one JS to Wasm call per frame, binds table columns directly and assumes live entity handles for the unit lookups.
- **Bevy** uses [bevy_ecs 0.20.1](https://docs.rs/bevy_ecs/0.20.1/bevy_ecs/) with cached query states and bundles. It drains pending removals after each walk and clears change trackers each frame.
- **Flecs** uses [flecs_ecs 0.2.2](https://docs.rs/flecs_ecs/0.2.2/flecs_ecs/) with its bundled Flecs 4.1.2, default safety checks, cached queries and deferred changes during walks. Each spawn uses the Rust entity builder with one `set` per component.

Bevy and Flecs run as native release builds. They share the [Rust frame schedule](./scene.rs) with all-Rust Koota. The TypeScript runs use the same frame functions as the existing Labs benchmarks. All use double precision, individual spawns and the same entity selections and update order. There is no scheduler, renderer, HTTP traffic or per-frame process communication. The measurements include differences in storage, API checks, code generation and runtime.

The harness compares four checksum values per scenario after the last measured frame and again one frame later. Both checks run after timing so the validation code cannot affect the optimized frame. They cover damage, health and shields for [unit lookup](scenarios/unit-lookup.ts), drawing, rotation and remaining steps for [tweens](scenarios/tweens.ts), drawing, fatigue, awareness and flags for [crowd](scenarios/crowd.ts), and population, position and heat for [particles](scenarios/particles.ts). The TypeScript runs also perform the scenarios' normal snapshot assertions.

## SIMD in the core and systems

The [native build](./build.ts) uses the same Rust systems for both columns. In the SIMD columns, the release compiler can vectorize the entire benchmark, including the systems, both ECS cores and the Flecs C library. The scalar builds disable loop and straight-line vectorization throughout. Both configurations keep link-time optimization off, use double precision and run on one thread.

The scalar build uses the generic hash lookup code in private copies of both locked versions of hashbrown. The SIMD build uses the platform default, NEON on this M4 Pro. Cargo's registry remains untouched. The [Koota Rust build](../../../packages/wasm/src/kernel/build.ts) keeps Wasm SIMD, relaxed SIMD and both Rust vectorizers disabled. Koota TS runs under V8 with its normal optimizations.

Both Bevy builds [assign each two-field position or size in one write](./bevy.rs) so change tracking runs once per component. LLVM disassembly showed packed double-precision adds (`fadd.2d`) in movement, slide and grow for both Bevy and Flecs. Their scalar builds had no packed floating-point arithmetic in the systems. SIMD-enabled builds still perform scalar work where the compiler finds no suitable vectorization. The comparison measures whole frames, including storage, lookups, change tracking and structural changes.

## Results

The TypeScript engine and plugin on December 22, 2026 were [#485](https://github.com/pmndrs/koota/pull/485) at 7783d71b, which includes canary e46bf316. The machine was an Apple M4 Pro with Node 24.14.0 and Rust 1.97.1. Each cell is the median of fresh process medians, in microseconds per frame, over 16 blocks at app size and 8 at large size. Lower is better. The runner rotates the configurations through the starting positions and repeats each order in reverse.

### How the TypeScript frames are written

The systems use Koota's public API and do the same work in the same order as the native ones.

- Queries are made once, as Bevy keeps its query states.
- Dense walks over whole tables use `tables()`. Walks picked by a sparse trait use `each`.
- Tweens that finish and particles that die are collected during the walk and removed after it, as in the Bevy systems.
- A hit reads both units through a `R(Stats)` view and looks for the shield once. The native systems also find it once.
- The hit loop works out its first index once. LLVM does this for the native systems and V8 does not.

The first four replaced versions that made each query every frame, used `each` throughout, changed structure inside the walks and took a snapshot for every read. Both versions ran on the same build in alternating processes and ended in the same state. The new frames were faster in every block. The table shows that change on canary 2b6b2eb1, before the engine changes. Working out the first index once came later and saved another 8% at app size and 11% at large size.

| Scenario    | App before | App after | Change | Large before | Large after | Change |
| ----------- | ---------: | --------: | -----: | -----------: | ----------: | -----: |
| Unit lookup |       3.04 |      1.33 | −56.4% |       110.99 |       50.51 | −54.2% |
| Tweens      |       4.80 |      3.71 | −22.4% |       197.74 |      164.10 | −16.7% |
| Crowd       |       3.38 |      3.05 |  −9.4% |       111.43 |      103.77 |  −6.9% |
| Particles   |       3.16 |      2.62 | −17.9% |        96.25 |       81.16 | −15.9% |

### App size

Each process ran 4,133 warmup frames and 48 timed batches of 256 frames. The first three scenarios have 512 entities. Particles spawns and retires 16 per frame, leaving 240 alive.

| Scenario    | Koota TS | TS plugin | TS table | Koota Rust | Bevy scalar | Bevy SIMD | Flecs scalar | Flecs SIMD |
| ----------- | -------: | --------: | -------: | ---------: | ----------: | --------: | -----------: | ---------: |
| Unit lookup |     1.18 |      1.10 |     1.09 |   **0.42** |        1.01 |      0.95 |         4.28 |       4.41 |
| Tweens      | **3.51** |           |     7.11 |       3.63 |        5.34 |      5.44 |         7.53 |       7.76 |
| Crowd       | **2.96** |           |    21.49 |       7.58 |       14.07 |     14.04 |        19.67 |      19.71 |
| Particles   |     2.12 |      1.91 |     2.35 |       2.02 |        1.58 |  **1.55** |         4.14 |       4.11 |

### Large size

Each process ran 1,061 warmup frames and 32 timed batches of 32 frames. The first three scenarios have 16,384 entities. Particles spawns and retires 512 per frame, leaving 7,680 alive.

| Scenario    |   Koota TS | TS plugin | TS table | Koota Rust | Bevy scalar | Bevy SIMD | Flecs scalar | Flecs SIMD |
| ----------- | ---------: | --------: | -------: | ---------: | ----------: | --------: | -----------: | ---------: |
| Unit lookup |      43.52 |     38.90 |    43.53 |  **16.64** |       45.54 |     42.49 |       147.62 |     151.19 |
| Tweens      |     151.26 |           |   224.20 | **143.25** |      204.57 |    202.49 |       232.05 |     231.90 |
| Crowd       | **102.18** |           |   399.39 |     203.07 |      405.29 |    404.20 |       361.83 |     357.03 |
| Particles   |      64.86 |     57.18 |    71.53 |      65.47 |       53.04 | **52.98** |       127.05 |     126.44 |

### Paired change in frame time

Each cell gives the median percentage change for the SIMD build against the named baseline, followed by the number of blocks in which it was faster. Negative values mean less time per frame. The runner computes the percentage within each block before taking the median, so it can differ from the ratio of the overall medians above.

| Size  | Scenario    | Bevy vs Koota TS | Bevy vs TS plugin | Bevy vs Bevy scalar | Flecs vs Koota TS | Flecs vs Flecs scalar |
| ----- | ----------- | ---------------: | ----------------: | ------------------: | ----------------: | --------------------: |
| App   | Unit lookup |   −19.3% (15/16) |    −14.2% (14/16) |       −6.1% (15/16) |    +276.3% (0/16) |          +3.6% (4/16) |
| App   | Tweens      |    +54.8% (0/16) |                   |        +2.2% (0/16) |    +121.2% (0/16) |          +3.2% (1/16) |
| App   | Crowd       |   +374.5% (0/16) |                   |       −0.3% (10/16) |    +566.0% (0/16) |          +0.4% (5/16) |
| App   | Particles   |   −26.9% (16/16) |    −19.0% (16/16) |       −1.3% (12/16) |     +94.1% (0/16) |         −1.3% (11/16) |
| Large | Unit lookup |      −2.0% (8/8) |       +9.5% (0/8) |         −6.8% (8/8) |     +247.3% (0/8) |           +3.2% (0/8) |
| Large | Tweens      |     +34.1% (0/8) |                   |         −1.1% (6/8) |      +53.5% (0/8) |           +0.1% (3/8) |
| Large | Crowd       |    +295.3% (0/8) |                   |         −0.5% (5/8) |     +249.7% (0/8) |           −1.2% (8/8) |
| Large | Particles   |     −18.3% (8/8) |       −7.5% (8/8) |         −0.2% (5/8) |      +95.0% (0/8) |           −1.2% (6/8) |

Every configuration matched at both checksum checkpoints in every block. All samples of these runs are included. Koota now chooses storage per world, so the storage the harness records from each trait no longer shows where automatic storage put it. The gap between Koota TS and TS table on crowd does. Pinning its tags to tables cost 7.3× as much frame time at app size and 3.9× at large size.

### What the plugin does

The plugin only rewrites code in `system()` and `createActions()`. To see its share alone, the same two source files were built with and without it and run six times each, in alternating processes. Times are medians in µs per frame.

| Scenario    | App without | App with | Change | Large without | Large with | Change |
| ----------- | ----------: | -------: | -----: | ------------: | ---------: | -----: |
| Unit lookup |        3.03 |     1.14 | −62.3% |        103.97 |      38.59 | −62.9% |
| Particles   |        2.23 |     1.94 | −13.0% |         66.20 |      57.36 | −13.4% |

- **Field readers.** `entity.get(Stats)!.attack` reads one column and creates no record. Ordinary `entity.get` code is then faster than the view that Koota TS needs for the same work.
- **Spawns.** `world.spawn(Position({ x }), Velocity, Age)` becomes a function that takes `x` and writes the columns. No config is created or matched.

### Engine changes

Two changes to the core came out of reading the machine code of both engines. Both are in canary since [#503](https://github.com/pmndrs/koota/pull/503).

- **Spawn.** A list of traits gets one compiled function that reads every value, places the row and writes each column once. Before, a spawn filled the defaults, made a merged record for each value and wrote the row again. The first spawn of a new list of traits costs about 36 µs more, for the compile.
- **Destroy.** The row that fills a vacated one is copied by a function bound to its columns, and the sparse membership words are read once.

A run on December 21 used an engine with a separate reader for each trait, which this branch had at the time. Koota TS took 1.11 µs on unit lookup at app size there. That reader made plain `entity.get` 10% slower in the Labs unit lookup bench, so it was left out of canary and later removed here.

### What is left of Bevy's lead

**Unit lookup.** Bevy does not have the shorter path. Each `world.get` probes a hash table by `TypeId` and makes a call, three times a hit. V8 checks the kind and bounds of every list between the entity and its value, and moves a cursor through memory. Readers written for one field remove the cursor. The plugin writes them, which puts Koota ahead at large size.

**Particles, movement.** Bevy adds two doubles at a time and took about 111 ns for 240 particles. V8 does not vectorize. The same loop over plain arrays with no ECS took 160 to 210 ns, so Koota's own part is small: `tables()` costs 9 ns, and about 14 more after a structural change. Typed columns did not help, since V8 reloads their address and length on every row unless the array is a constant.

**Particles, by part.** Timers in temporary copies of the TS plugin and Bevy SIMD frames split them into their steps. Times are nanoseconds per frame with the cost of the timers taken out, and each is the median of seven runs. The parts add up to 3% to 7% less than the frames without timers.

| Part                    | App, TS plugin | App, Bevy | Difference | Large, TS plugin | Large, Bevy | Difference |
| ----------------------- | -------------: | --------: | ---------: | ---------------: | ----------: | ---------: |
| Add Heat                |            215 |       228 |        −13 |            6,758 |       8,603 |     −1,845 |
| Spawn                   |            252 |       211 |        +41 |            8,394 |       6,424 |     +1,970 |
| Move                    |            201 |        96 |       +105 |            5,414 |       3,386 |     +2,028 |
| Walk Heat and remove it |            284 |       303 |        −19 |            8,472 |      10,395 |     −1,923 |
| Walk Age                |            233 |       266 |        −33 |            6,691 |       7,827 |     −1,136 |
| Destroy                 |            607 |       335 |       +272 |           19,593 |      14,093 |     +5,500 |
| All parts               |          1,792 |     1,443 |       +349 |           55,326 |      50,734 |     +4,592 |

Destroy is most of the difference. It takes 38 ns per entity against 21 in Bevy at app size and 28 at large size. A spawn takes 16 ns against 13. With no Heat in the world a destroy takes 30 ns, so a sparse trait makes it dearer even when the entity does not hold it. Taking the sparse membership steps out of destroy saved only 2 ns per entity at app size and 5 at large size, so they explain part of that. The rest has no cause yet. Koota also keeps a list of living entities, a revision for each trait and a check for listeners. Taking out one of these at a time did not make the frame faster in an earlier test.

SIMD explains little of this. Bevy without it takes 1.3% longer at app size and about the same at large size.

### Why unit lookup cost more in TypeScript before

This analysis is of the frame as it was on December 19 and canary f47c17aa. The scenario has since taken the read-only query described below, and the engine has changed as described above.

Each app frame resolves 128 hits, writes two health values and changes one shield. The hit loop requested 256 Stats snapshots. It uses only attack from one and defense from the other. For a shielded target it checks membership twice, once in `has` and again in `get`.

V8 inlined [entity.get](https://github.com/pmndrs/koota/blob/f47c17aa12dc36210a9db68ebb2fb2d02d32bc78/packages/core/src/entity/methods.ts#L182-L194) into the frame. The call to the generated reader inside it saw multiple functions and became generic. The optimized code still called the Stats reader twice per hit. GC traces measured about 12 KiB of allocation per app frame and 384 KiB per large frame. Reusing a Stats output record removed about 10 KiB and 320 KiB respectively, yet saved only 10% and 4% of frame time. The reader still dispatches and fills both fields.

A [read-only query](https://github.com/pmndrs/koota/blob/f47c17aa12dc36210a9db68ebb2fb2d02d32bc78/packages/core/src/view/lookup.ts) gives Stats its own lookup function. Every unit has Stats, so the query can assume membership. Create the query once outside the frame.

```ts
const stats = world.query(Read(Stats))
```

Inside the hit loop, read each field before the next lookup moves the cursor. An absent Shield returns `undefined`.

```ts
let dealt = stats.get(attacker).attack - stats.get(target).defense
dealt -= target.get(Shield)?.block ?? 0
damage += dealt
```

A separate run on the same Canary commit interleaved eight configurations in eight balanced blocks. Times are medians in µs per frame. All TypeScript variants kept the imported traits, automatic storage, health writes and shield changes. The extra warmup read both Stats and Health through the entity and world APIs before the scenario ran.

| Lookup path                             |  App |  Large |
| --------------------------------------- | ---: | -----: |
| Canary as written                       | 3.16 | 108.74 |
| Canary with the code above              | 1.24 |  48.56 |
| Same code after extra warmup            | 1.28 |  50.43 |
| Field readers using closures, prototype | 1.02 |  39.14 |
| Generated field readers, prototype      | 0.82 |  36.26 |
| Bevy scalar                             | 1.03 |  45.79 |
| Bevy SIMD                               | 0.97 |  42.94 |
| Koota Rust, scalar Wasm                 | 0.42 |  16.83 |

Both temporary prototypes bound a reader to each numeric field before the frame. Each call located the current row or sparse entry, checked membership and returned one value. The generated version created a separate function for each field. These experiments used internal storage for live entities with traits that started in tables. They measured the potential of reading single fields. The Vite plugin now [generates such readers](#what-the-plugin-does).

The TypeScript variants matched the original damage, weighted health, shields and block totals on every frame for 2,048 frames at each size. Shield moved from tables to sparse storage on frame 1,024 at app size and 256 at large size. The [Rust kernel](./kernel.rs) assumes live handles and present Stats, locates each participant once and reads columns directly.

### Particle performance across Canary commits

Particles is the only scenario here that destroys entities each frame. A separate run compared [the baseline](https://github.com/pmndrs/koota/commit/d675f025a2894a0245fd6e62c6ea8b4cbf855e53), [the spawn change](https://github.com/pmndrs/koota/pull/486) and [the subsequent destroy change](https://github.com/pmndrs/koota/pull/489). Each block ran the same TypeScript worker on all three production builds with automatic storage and again with Heat pinned to tables. The run used each of the six possible commit orders three times and kept the same warmup, batch sizes and checksum checks as above.

Times are medians in µs per frame for this run. The last three columns show the median change within blocks and how often the newer build was faster. Each individual change is relative to its parent.

| Size  | Heat  | Before (d675f025) | Spawn (160e283e) | Both (f47c17aa) |   Spawn change | Destroy change |       Combined |
| ----- | ----- | ----------------: | ---------------: | --------------: | -------------: | -------------: | -------------: |
| App   | Auto  |              3.85 |             3.30 |            3.28 | −14.1% (18/18) |  −0.4% (10/18) | −14.4% (18/18) |
| App   | Table |              4.09 |             3.53 |            3.44 | −13.3% (18/18) |  −2.2% (17/18) | −15.3% (18/18) |
| Large | Auto  |            112.98 |            91.26 |           93.68 | −19.5% (18/18) |   +2.7% (0/18) | −17.2% (18/18) |
| Large | Table |            122.48 |           103.00 |          102.57 | −15.8% (18/18) |  −0.5% (11/18) | −16.3% (18/18) |

Automatic storage moved Heat to sparse storage at both sizes. Even though Heat expires before a particle dies, the world still tracks it by entity ID. The destroy code can reuse the archetype it already found, but it still checks sparse membership. With Heat pinned to tables the world has no sparse traits or removal listeners, so destroy skips those checks too.

With automatic storage the spawn change accounted for the improvement at both sizes. The destroy change had little effect at app size and increased frame time in all 18 large blocks. A second comparison of just the two latest builds alternated their order over 24 pairs of fresh processes running large particles with automatic storage. The newer build was slower in 20 pairs, with a median increase of 3.5%. Both state checks still matched.

Two temporary builds tested whether the second check of the listener revision in `holdsQuietMembership` contributed to the slowdown. Passing in the removal words already read by `destroyQuietEntity` in a copy of the compiled JS saved 2.4% against Canary (20 of 24 pairs). Rebuilding from TypeScript with `holdsQuietMembership` reading `ctx.removalWords` directly saved 1.6% (17 of 24 pairs). These large particle runs suggest that reusing the result helps. The commit tables above use unmodified commits throughout. The core now passes the words in.
