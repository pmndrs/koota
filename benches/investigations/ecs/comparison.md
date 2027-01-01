# Koota, Bevy ECS and Flecs on the scenarios

Every [application scenario](../../scenarios/assumptions.md) except nav mesh has a port to Bevy ECS and to Flecs in [src/bin](./src/bin), built as native code and as Wasm. Koota, Bevy Wasm and Flecs Wasm all run in V8. Times are µs per frame on one thread, from Koota canary `699f3515`.

Koota is timed twice. **Koota** is the scenario file as written. **Koota, plugin** is the same file built with Koota's Vite plugin, which compiles the systems.

| Koota's time as a multiple of | Koota, 512 | With the plugin, 512 | Koota, 16384 | With the plugin, 16384 | Rows the plugin build leads |
| ----------------------------- | ---------: | -------------------: | -----------: | ---------------------: | --------------------------: |
| Bevy                          |        2.5 |                  1.7 |          2.0 |                    1.4 |               4 and 8 of 38 |
| Bevy Wasm                     |        1.6 |                  1.1 |          1.4 |                    1.0 |             18 and 20 of 38 |
| Flecs                         |        1.0 |                  0.6 |          1.0 |                    0.7 |             31 and 31 of 38 |
| Flecs Wasm                    |        0.6 |                  0.4 |          0.6 |                    0.4 |             36 and 34 of 38 |

The multiples are geometric means over 38 rows. Below 1 Koota is faster. The last column counts rows at 512 and at 16384 entities.

- **JavaScript against Wasm.** With the plugin Koota is level with Bevy in Wasm, at 1.0 to 1.1 times its time, and takes 0.4 times as long as Flecs in Wasm.
- **Native code.** Bevy has the lowest time in 34 rows at 512 entities and 27 at 16384. In Wasm it takes 1.4 to 1.6 times as long as its native build, and Flecs 1.6 to 1.7 times.
- **The plugin** takes 31% to 34% off Koota's time. Reads by entity gain most: unit lookup takes 0.19 to 0.28 of its plain time, ownership 0.27 to 0.32, scene graph 0.34 to 0.40, actor parts 0.41 to 0.51 and skirmish 0.43 to 0.45. N-body written with `each` takes three quarters of its plain time, which brings it level with `tables`. Neighbors does not change.

## Where the gaps are

Koota with the plugin as a multiple of Bevy, over both sizes:

| Work                                 | Scenarios                                                  |       Bevy |  Bevy Wasm |
| ------------------------------------ | ---------------------------------------------------------- | ---------: | ---------: |
| Traits and entities that come and go | Crowd                                                      | 0.6 to 0.7 | 0.4 to 0.5 |
|                                      | Agent states, tweens, dungeon, particles other than steady | 0.7 to 2.2 | 0.4 to 1.6 |
| Reads by entity                      | Unit lookup, ownership, neighbors                          | 0.9 to 2.0 | 0.7 to 1.5 |
| Plain walks                          | Movement, steady particles, N-body                         | 1.7 to 4.4 | 1.0 to 2.2 |
| Listing the sources of a target      | Actor parts, scene graph, squads, inventory                | 1.0 to 2.0 | 0.8 to 1.8 |
| Links between many entities          | Flock                                                      | 1.4 to 1.5 |        1.0 |
| Projection and listeners             | Cold UI                                                    | 0.6 to 1.1 | 0.4 to 0.6 |
|                                      | Card table                                                 | 0.9 to 2.7 | 0.7 to 1.8 |
| Whole games                          | Skirmish                                                   | 1.7 to 1.9 | 1.1 to 1.3 |
|                                      | Sandbox                                                    |        3.2 | 2.1 to 2.4 |

## 512 entities

| Scenario                | Koota | Koota, plugin |     Bevy | Bevy Wasm | Flecs | Flecs Wasm | Plugin ÷ Bevy | Plugin ÷ Bevy Wasm |
| ----------------------- | ----: | ------------: | -------: | --------: | ----: | ---------: | ------------: | -----------------: |
| Movement                |  1.43 |          1.23 | **0.36** |      0.84 |  0.42 |       0.78 |           3.4 |                1.5 |
| Movement, 12 kinds      |  1.63 |          1.41 | **0.48** |      0.92 |  0.68 |       1.14 |           2.9 |                1.5 |
| Movement, 1 in 16 moves |  0.25 |          0.15 | **0.04** |      0.07 |  0.12 |       0.21 |           4.4 |                2.2 |
| Unit lookup             |  2.87 |          0.57 | **0.47** |      0.67 |  1.80 |       2.70 |           1.2 |                0.8 |
| Unit lookup, 12 kinds   |  2.88 |          0.56 | **0.51** |      0.72 |  1.75 |       2.70 |           1.1 |                0.8 |
| N-body                  |   276 |           274 |  **161** |       269 |   174 |        303 |           1.7 |                1.0 |
| Neighbors               |   268 |           265 |  **145** |       193 |   299 |        412 |           1.8 |                1.4 |
| Particles               |  2.62 |          1.85 | **1.00** |      2.01 |  3.21 |       5.98 |           1.9 |                0.9 |
| Particles, steady       |  0.62 |          0.51 | **0.18** |      0.33 |  0.27 |       0.55 |           2.9 |                1.5 |
| Particles, heavy        |  2.97 |          2.15 | **1.33** |      2.69 |  5.37 |       9.84 |           1.6 |                0.8 |
| Particles, one kind     |  2.74 |          2.26 | **1.10** |      2.16 |  4.23 |       7.71 |           2.1 |                1.0 |
| Particles, 12 kinds     |  3.82 |          3.19 | **1.58** |      2.74 |  5.22 |       9.01 |           2.0 |                1.2 |
| Agent states            |  3.36 |      **3.18** |     4.15 |      7.19 |  5.75 |       9.87 |           0.8 |                0.4 |
| Agent states, 12 kinds  |  3.38 |      **3.19** |     4.39 |      7.35 |  7.21 |       11.4 |           0.7 |                0.4 |
| Dungeon                 |  2.60 |          2.17 | **0.97** |      1.37 |  1.98 |       3.38 |           2.2 |                1.6 |
| Dungeon, level flags    |  2.66 |          2.20 | **1.41** |      1.81 |  2.90 |       4.93 |           1.6 |                1.2 |
| Crowd                   |  3.06 |      **2.75** |     4.87 |      6.70 |  6.48 |       11.5 |           0.6 |                0.4 |
| Tweens                  |  4.56 |          3.49 | **2.49** |      3.77 |  7.09 |       12.3 |           1.4 |                0.9 |
| Actor parts             |  7.10 |          3.14 | **1.57** |      2.05 |  4.92 |       8.11 |           2.0 |                1.5 |
| Actor parts, 12 kinds   |  8.50 |          3.51 | **1.83** |      2.31 |  13.0 |       21.7 |           1.9 |                1.5 |
| Squads                  |  6.05 |          3.98 | **3.09** |      4.74 |  4.54 |       7.38 |           1.3 |                0.8 |
| Squads, 12 kinds        |  7.40 |          4.42 | **3.37** |      4.98 |  18.1 |       25.5 |           1.3 |                0.9 |
| Ownership               |  3.24 |          0.88 | **0.43** |      0.60 |  2.12 |       3.30 |           2.0 |                1.5 |
| Ownership, 12 kinds     |  3.26 |          0.88 | **0.56** |      0.77 |  2.12 |       3.28 |           1.6 |                1.1 |
| Inventory               |  6.77 |          6.29 | **3.98** |      8.03 |  8.10 |       13.7 |           1.6 |                0.8 |
| Inventory, 12 kinds     |  8.56 |          7.80 | **4.79** |      8.42 |  17.4 |       26.3 |           1.6 |                0.9 |
| Flock, fixed            |  47.2 |          42.8 | **27.8** |      43.8 |   133 |        189 |           1.5 |                1.0 |
| Flock, settled          |  48.0 |          44.3 | **30.3** |      44.9 |   134 |        194 |           1.5 |                1.0 |
| Flock, scattered        |  49.3 |          44.5 | **31.0** |      46.5 |   138 |        201 |           1.4 |                1.0 |
| Scene graph, 1%         |  1.95 |          0.78 | **0.55** |      0.65 |  0.88 |       1.54 |           1.4 |                1.2 |
| Scene graph, 10%        |  14.6 |          5.17 | **2.64** |      3.48 |  8.46 |       14.8 |           2.0 |                1.5 |
| Cold UI, headless       |  0.22 |          0.16 | **0.16** |      0.28 |  0.46 |       0.88 |           1.1 |                0.6 |
| Cold UI, reactive       |  1.47 |      **1.23** |     1.32 |      2.25 |  1.73 |       3.64 |           0.9 |                0.5 |
| Card table, headless    |  8.27 |          7.75 | **3.15** |      4.53 |  10.1 |       16.7 |           2.5 |                1.7 |
| Card table, polled      |  12.9 |          12.1 | **4.51** |      6.62 |  15.6 |       23.4 |           2.7 |                1.8 |
| Card table, reactive    |  16.8 |          15.9 | **14.3** |      19.6 |  17.6 |       28.0 |           1.1 |                0.8 |
| Skirmish                |  28.0 |          12.0 | **6.45** |      9.24 |  13.6 |       24.1 |           1.9 |                1.3 |
| Sandbox                 |  15.7 |          11.2 | **3.47** |      5.29 |  9.61 |       15.3 |           3.2 |                2.1 |

## 16384 entities

| Scenario                |   Koota | Koota, plugin |     Bevy | Bevy Wasm |    Flecs | Flecs Wasm | Plugin ÷ Bevy | Plugin ÷ Bevy Wasm |
| ----------------------- | ------: | ------------: | -------: | --------: | -------: | ---------: | ------------: | -----------------: |
| Movement                |    48.7 |          45.1 |     20.2 |      28.8 | **18.0** |       24.9 |           2.2 |                1.6 |
| Movement, 12 kinds      |    52.4 |          47.2 |     21.3 |      30.3 | **19.4** |       27.1 |           2.2 |                1.6 |
| Movement, 1 in 16 moves |    3.24 |          2.98 | **0.69** |      1.64 |     0.72 |       1.40 |           4.3 |                1.8 |
| Unit lookup             |    91.3 |      **21.7** |     25.5 |      32.4 |     56.0 |       94.7 |           0.9 |                0.7 |
| Unit lookup, 12 kinds   |     102 |          28.2 | **27.1** |      34.9 |     58.5 |       96.2 |           1.0 |                0.8 |
| N-body                  |    4445 |          4336 | **2575** |      4272 |     2636 |       4449 |           1.7 |                1.0 |
| Neighbors               |   14589 |         14455 | **9735** |     11534 |    13555 |      18677 |           1.5 |                1.3 |
| Particles               |    79.6 |          58.0 | **32.0** |      63.7 |     97.1 |        182 |           1.8 |                0.9 |
| Particles, steady       |    14.8 |          12.9 |     7.08 |      10.2 | **6.38** |       11.9 |           1.8 |                1.3 |
| Particles, heavy        |    97.1 |          74.6 | **72.5** |      88.1 |      162 |        301 |           1.0 |                0.8 |
| Particles, one kind     |    84.2 |          70.7 | **41.6** |      71.4 |      127 |        239 |           1.7 |                1.0 |
| Particles, 12 kinds     |     104 |          87.6 | **51.2** |      91.7 |      145 |        257 |           1.7 |                1.0 |
| Agent states            |     106 |       **101** |      139 |       234 |      198 |        328 |           0.7 |                0.4 |
| Agent states, 12 kinds  |     107 |       **104** |      143 |       240 |      218 |        342 |           0.7 |                0.4 |
| Dungeon                 |    56.5 |          48.9 | **36.1** |      46.0 |     56.4 |       87.8 |           1.4 |                1.1 |
| Dungeon, level flags    |    56.6 |      **48.9** |     54.2 |      63.0 |     73.0 |        114 |           0.9 |                0.8 |
| Crowd                   | **100** |           106 |      146 |       207 |      227 |        367 |           0.7 |                0.5 |
| Tweens                  |     188 |           170 |  **100** |       146 |      224 |        385 |           1.7 |                1.2 |
| Actor parts             |     326 |           166 | **87.2** |      93.8 |      166 |        276 |           1.9 |                1.8 |
| Actor parts, 12 kinds   |     298 |           124 | **81.3** |      96.8 |      283 |        469 |           1.5 |                1.3 |
| Squads                  |     271 |           185 |  **142** |       193 |      207 |        303 |           1.3 |                1.0 |
| Squads, 12 kinds        |     267 |           176 |  **148** |       200 |      860 |       1201 |           1.2 |                0.9 |
| Ownership               |     105 |          30.9 | **29.6** |      34.5 |     73.2 |        112 |           1.0 |                0.9 |
| Ownership, 12 kinds     |     105 |          33.4 | **32.6** |      39.1 |     74.3 |        116 |           1.0 |                0.9 |
| Inventory               |     269 |           237 |  **233** |       288 |      407 |        653 |           1.0 |                0.8 |
| Inventory, 12 kinds     |     302 |           274 |  **201** |       316 |     1080 |       1371 |           1.4 |                0.9 |
| Flock, fixed            |    1548 |          1425 |  **970** |      1393 |     4175 |       6512 |           1.5 |                1.0 |
| Flock, settled          |    1606 |          1445 | **1024** |      1438 |     4242 |       6598 |           1.4 |                1.0 |
| Flock, scattered        |    1630 |          1508 |  **997** |      1445 |     4256 |       6701 |           1.5 |                1.0 |
| Scene graph, 1%         |    68.9 |          26.5 | **23.4** |      26.6 |     52.6 |       76.1 |           1.1 |                1.0 |
| Scene graph, 10%        |     599 |           205 |  **124** |       152 |      442 |        650 |           1.6 |                1.3 |
| Cold UI, headless       |    4.19 |      **2.38** |     4.09 |      6.79 |     12.0 |       20.7 |           0.6 |                0.4 |
| Cold UI, reactive       |    48.2 |      **41.4** |     65.4 |       114 |     55.7 |        120 |           0.6 |                0.4 |
| Card table, headless    |     326 |           292 |  **143** |       182 |      397 |        594 |           2.0 |                1.6 |
| Card table, polled      |     532 |           489 |  **219** |       280 |      557 |        808 |           2.2 |                1.7 |
| Card table, reactive    |     773 |       **646** |      706 |       931 |      684 |       1144 |           0.9 |                0.7 |
| Skirmish                |     870 |           389 |  **232** |       356 |      460 |        817 |           1.7 |                1.1 |
| Sandbox                 |     688 |           542 |  **167** |       229 |      393 |        567 |           3.2 |                2.4 |

## Same work

A port does the setup and the frame of its scenario file step by step: the same entities in the same order, the same reads and the same changes. It uses the same features too: a link that is a relation in Koota is one in every engine, and a change that Koota tells a listener of one entity is told to such a listener everywhere. No port skips, caches or repeats a step. Changes found during a walk are applied after it.

Every run checks this. Bevy and Flecs must end in the same state, native and in Wasm, and N-body, neighbors and scene graph also compare that state with Koota's. The other Koota runs assert the checks of their scenario file. Sine and cosine are computed as V8 computes them, so the last digit matches too, except in flock, where each engine adds up the neighbors in an order of its own and the first eight digits are compared.

Some differences remain, because the engines differ:

- **Targets in Flecs.** Entities with the same target share a table, so Flecs reads the target once per table in actor parts, squads and skirmish. The others read it for every entity. This favors Flecs with one kind. With 12 kinds each target needs up to 12 tables, which works against it. Keeping the relation out of the tables takes 0.53 to 1.04 times as long there, and 1.4 to 2.7 times with one kind.
- **Several targets.** A Bevy relationship has one target, so the six neighbors of a boid in flock are six relationships. As a plain list in a component flock takes Bevy about 0.7 times as long and Flecs 0.4 times.
- **Listeners.** In cold UI and card table each entity has listeners of its own. Bevy has observers of one entity. Flecs tries every observer of a component on each of its events, so there each entity holds a list of callbacks that one observer calls. Bevy has no event for a write, so its ports send one.
- **Lookups.** Bevy reads several components of another entity in one lookup in unit lookup, actor parts, neighbors and dungeon, where Koota makes one for each trait. Flecs does so in the first two.
- **Bookkeeping.** Only Bevy records when each component was last written.

## How each engine is asked

Each port uses the fastest documented form we measured for that work.

- **Koota** runs the scenario file unchanged on the production build. The plugin column is that file built by Vite with `koota()`. Storage is left to Koota.
- **Bevy** 0.20.1 keeps its queries between frames and reads other entities through them. Components that come and go use sparse sets. Walks use `for_each` in movement, particles, dungeon, actor parts, flock and squads, where it was faster, by up to 3.4 times. The others use a loop.
- **Flecs** 4.1, through `flecs_ecs` 0.2.2, uses cached queries and exclusive pairs, and spawns each entity in one step. In nine scenarios a flag or link that comes and goes stays out of the tables with `DontFragment`. A query that starts from any target of such a pair can miss some, so agent states starts from the state of an agent. The safety locks are off, as its README says to do for a release.

## Builds

Bevy and Flecs are compiled from one source for both targets, with full link time optimization, one codegen unit and no other flags. Wasm runs in Node, in the same V8 as Koota, and uses no SIMD, which the target leaves off by default. Native code does, which probably explains much of its lead on plain walks.

These are ordinary release builds. On four scenarios a Bevy build for the browser target with its default features was within 4% of this one. Flecs does not officially support the WASI target used here, and an Emscripten build was not tried.

## Method

- Every engine runs in a fresh process, one at a time, for the same number of frames. A run warms up for about 0.4 seconds of Koota's time and takes 32 samples of about 2 ms.
- A row runs in 5 blocks with the order of the engines rotated and reversed. Its time is the median of the 5 process medians.
- Cold UI and card table were timed again after another program disturbed one of their rows. Flecs in inventory with 12 kinds varies by up to 30% between runs.
- Where a scenario has several Koota benches, a cell shows the fastest: `each` and `tables` for N-body, and `entity.get`, `world.get` and `view.get` for neighbors.
- Apple M4 Pro, Node 24.14.0, Rust 1.97.1.

## Reproduce

```sh
git worktree add --detach ../koota-base canary
pnpm --dir ../koota-base install
pnpm bench:ecs --against ../koota-base
pnpm bench:ecs --against ../koota-base --size large
```

Name scenarios to limit the run, as in `pnpm bench:ecs --against ../koota-base flock squads --blocks 3`. It needs Rust with the `wasm32-wasip1` target, and LLVM from Homebrew or at `LLVM_PATH`. Raw samples go to `benches/.labs/ecs`.
