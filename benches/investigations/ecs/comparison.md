# Koota, Bevy ECS and Flecs on the scenarios

Every [application scenario](../../scenarios/assumptions.md) has a port to Bevy ECS and to Flecs in [src/bin](./src/bin), built as native code and as Wasm. Koota, Bevy Wasm and Flecs Wasm all run in V8. Times are µs per frame on one thread, from Koota canary `864e03d3`.

Koota is timed twice. **Koota** is the scenario file as written. **Koota, plugin** is the same file built with Koota's Vite plugin, which compiles the systems.

| Koota's time as a multiple of | Koota, 512 | With the plugin, 512 | Koota, 16384 | With the plugin, 16384 | Rows the plugin build leads |
| ----------------------------- | ---------: | -------------------: | -----------: | ---------------------: | --------------------------: |
| Bevy                          |        2.9 |                  2.1 |          2.3 |                    1.8 |               1 and 5 of 38 |
| Bevy Wasm                     |        1.8 |                  1.3 |          1.6 |                    1.2 |             10 and 13 of 38 |
| Flecs                         |        1.1 |                  0.8 |          1.1 |                    0.8 |             24 and 24 of 38 |
| Flecs Wasm                    |        0.7 |                  0.5 |          0.7 |                    0.5 |             34 and 33 of 38 |

The multiples are geometric means over 38 rows. Below 1 Koota is faster. The last column counts rows at 512 and at 16384 entities.

- **JavaScript against Wasm.** With the plugin Koota takes 1.2 to 1.3 times as long as Bevy in Wasm and half as long as Flecs in Wasm.
- **Native code.** Bevy has the lowest time in 37 rows at 512 entities and 30 at 16384. In Wasm it takes 1.4 to 1.6 times as long as its native build, and Flecs 1.6 to 1.7 times.
- **The plugin** takes about a quarter off Koota's time. Reads by entity gain most: unit lookup takes 0.19 to 0.27 of its plain time, ownership 0.28 to 0.32 and skirmish 0.43 to 0.46. N-body and neighbors do not change.

## Where the gaps are

Koota with the plugin as a multiple of Bevy, over both sizes:

| Work                                 | Scenarios                                                  |       Bevy |  Bevy Wasm |
| ------------------------------------ | ---------------------------------------------------------- | ---------: | ---------: |
| Traits and entities that come and go | Crowd                                                      | 0.6 to 0.7 | 0.4 to 0.5 |
|                                      | Agent states, tweens, dungeon, particles other than steady | 0.9 to 2.3 | 0.7 to 1.6 |
| Reads by entity                      | Unit lookup, ownership, neighbors                          | 0.9 to 2.1 | 0.7 to 1.5 |
| Plain walks                          | Movement, steady particles, N-body                         | 1.7 to 5.0 | 1.0 to 2.6 |
| Listing the sources of a target      | Actor parts, scene graph, squads, inventory                | 1.1 to 3.5 | 0.8 to 2.8 |
| Links between many entities          | Flock                                                      | 2.8 to 3.0 | 2.2 to 2.3 |
| Projection and listeners             | Cold UI                                                    | 0.6 to 2.2 | 0.3 to 1.0 |
|                                      | Card table                                                 | 2.6 to 4.4 | 2.0 to 3.0 |
| Whole games                          | Skirmish                                                   | 1.8 to 1.9 | 1.2 to 1.3 |
|                                      | Sandbox                                                    | 3.2 to 3.5 |        2.3 |

## 512 entities

| Scenario                | Koota | Koota, plugin |     Bevy | Bevy Wasm | Flecs | Flecs Wasm | Plugin ÷ Bevy | Plugin ÷ Bevy Wasm |
| ----------------------- | ----: | ------------: | -------: | --------: | ----: | ---------: | ------------: | -----------------: |
| Movement                |  1.43 |          1.27 | **0.37** |      0.85 |  0.42 |       0.79 |           3.4 |                1.5 |
| Movement, 12 kinds      |  1.70 |          1.45 | **0.49** |      0.93 |  0.66 |       1.17 |           3.0 |                1.6 |
| Movement, 1 in 16 moves |  0.26 |          0.18 | **0.04** |      0.07 |  0.12 |       0.21 |           5.0 |                2.6 |
| Unit lookup             |  2.89 |          0.56 | **0.48** |      0.67 |  1.76 |       2.74 |           1.2 |                0.8 |
| Unit lookup, 12 kinds   |  2.92 |          0.56 | **0.51** |      0.73 |  1.75 |       2.76 |           1.1 |                0.8 |
| N-body                  |   280 |           284 |  **162** |       275 |   176 |        307 |           1.7 |                1.0 |
| Neighbors               |   273 |           273 |  **148** |       195 |   293 |        399 |           1.8 |                1.4 |
| Particles               |  2.70 |          2.33 | **1.01** |      2.00 |  3.25 |       5.99 |           2.3 |                1.2 |
| Particles, steady       |  0.63 |          0.54 | **0.18** |      0.34 |  0.27 |       0.55 |           3.0 |                1.6 |
| Particles, heavy        |  3.13 |          2.72 | **1.34** |      2.67 |  5.36 |       9.79 |           2.0 |                1.0 |
| Particles, one kind     |  2.86 |          2.45 | **1.14** |      2.21 |  4.20 |       7.80 |           2.2 |                1.1 |
| Particles, 12 kinds     |  4.03 |          3.54 | **1.54** |      2.78 |  5.26 |       9.17 |           2.3 |                1.3 |
| Agent states            |  3.41 |          3.23 | **2.46** |      4.16 |  4.42 |       8.93 |           1.3 |                0.8 |
| Agent states, 12 kinds  |  3.43 |          3.28 | **2.63** |      4.26 |  5.07 |       9.63 |           1.2 |                0.8 |
| Dungeon                 |  2.61 |          2.27 | **0.98** |      1.39 |  2.00 |       3.40 |           2.3 |                1.6 |
| Dungeon, level flags    |  2.64 |          2.31 | **1.44** |      1.81 |  2.91 |       5.02 |           1.6 |                1.3 |
| Crowd                   |  3.10 |      **2.84** |     4.79 |      6.79 |  6.46 |       11.7 |           0.6 |                0.4 |
| Tweens                  |  4.54 |          3.58 | **2.42** |      3.81 |  7.16 |       12.5 |           1.5 |                0.9 |
| Actor parts             |  7.33 |          5.11 | **1.57** |      2.08 |  5.02 |       8.13 |           3.2 |                2.5 |
| Actor parts, 12 kinds   |  8.73 |          6.44 | **1.82** |      2.33 |  13.4 |       21.9 |           3.5 |                2.8 |
| Squads                  |  6.12 |          4.98 | **3.18** |      4.80 |  4.68 |       7.38 |           1.6 |                1.0 |
| Squads, 12 kinds        |  7.50 |          6.35 | **3.32** |      5.04 |  18.0 |       25.9 |           1.9 |                1.3 |
| Ownership               |  3.28 |          0.94 | **0.44** |      0.61 |  2.11 |       3.32 |           2.1 |                1.5 |
| Ownership, 12 kinds     |  3.28 |          0.93 | **0.59** |      0.78 |  2.06 |       3.33 |           1.6 |                1.2 |
| Inventory               |  6.82 |          6.43 | **4.18** |      8.07 |  8.25 |       14.0 |           1.5 |                0.8 |
| Inventory, 12 kinds     |  8.70 |          8.34 | **4.94** |      8.58 |  17.7 |       26.4 |           1.7 |                1.0 |
| Flock, fixed            |  58.0 |          54.4 | **19.4** |      25.2 |  50.2 |       57.4 |           2.8 |                2.2 |
| Flock, settled          |  61.3 |          57.9 | **19.7** |      25.8 |  50.3 |       57.7 |           2.9 |                2.2 |
| Flock, scattered        |  62.8 |          59.2 | **20.1** |      26.0 |  51.3 |       58.5 |           2.9 |                2.3 |
| Scene graph, 1%         |  1.80 |          1.09 | **0.56** |      0.67 |  0.90 |       1.58 |           1.9 |                1.6 |
| Scene graph, 10%        |  15.3 |          8.02 | **2.70** |      3.56 |  8.47 |       15.0 |           3.0 |                2.3 |
| Cold UI, headless       |  0.22 |          0.16 | **0.15** |      0.28 |  0.46 |       0.87 |           1.1 |                0.6 |
| Cold UI, reactive       |  1.47 |          1.24 | **0.72** |      1.57 |  1.36 |       2.56 |           1.7 |                0.8 |
| Card table, headless    |  10.5 |          9.87 | **3.18** |      4.52 |  10.1 |       16.7 |           3.1 |                2.2 |
| Card table, polled      |  15.1 |          14.4 | **4.46** |      6.69 |  15.4 |       23.9 |           3.2 |                2.2 |
| Card table, reactive    |  19.0 |          18.3 | **5.32** |      8.45 |  15.8 |       24.6 |           3.4 |                2.2 |
| Skirmish                |  28.6 |          12.2 | **6.46** |      9.14 |  13.9 |       24.8 |           1.9 |                1.3 |
| Sandbox                 |  16.2 |          12.2 | **3.48** |      5.38 |  9.66 |       15.6 |           3.5 |                2.3 |

## 16384 entities

| Scenario                |   Koota | Koota, plugin |     Bevy | Bevy Wasm |    Flecs | Flecs Wasm | Plugin ÷ Bevy | Plugin ÷ Bevy Wasm |
| ----------------------- | ------: | ------------: | -------: | --------: | -------: | ---------: | ------------: | -----------------: |
| Movement                |    50.4 |          47.2 |     20.8 |      29.7 | **18.5** |       25.6 |           2.3 |                1.6 |
| Movement, 12 kinds      |    54.1 |          49.0 |     21.9 |      31.1 | **20.2** |       28.0 |           2.2 |                1.6 |
| Movement, 1 in 16 moves |    3.34 |          3.05 | **0.71** |      1.69 |     0.74 |       1.43 |           4.3 |                1.8 |
| Unit lookup             |    95.8 |      **22.4** |     26.3 |      33.3 |     58.3 |       96.6 |           0.9 |                0.7 |
| Unit lookup, 12 kinds   |    98.8 |      **26.9** |     27.5 |      34.9 |     61.0 |       99.8 |           1.0 |                0.8 |
| N-body                  |    4526 |          4470 | **2663** |      4450 |     2715 |       4646 |           1.7 |                1.0 |
| Neighbors               |   14640 |         14588 | **9552** |     11788 |    13656 |      18718 |           1.5 |                1.2 |
| Particles               |    83.8 |          70.0 | **33.3** |      63.8 |     99.6 |        184 |           2.1 |                1.1 |
| Particles, steady       |    15.1 |          13.2 |     7.01 |      10.3 | **6.35** |       12.1 |           1.9 |                1.3 |
| Particles, heavy        |     101 |          86.5 | **73.8** |      89.5 |      162 |        302 |           1.2 |                1.0 |
| Particles, one kind     |    87.2 |          73.6 | **42.7** |      71.7 |      130 |        239 |           1.7 |                1.0 |
| Particles, 12 kinds     |     108 |          92.9 | **50.2** |      92.7 |      144 |        258 |           1.8 |                1.0 |
| Agent states            |     106 |           104 | **84.0** |       139 |      144 |        285 |           1.2 |                0.8 |
| Agent states, 12 kinds  |     108 |           105 | **88.2** |       143 |      164 |        296 |           1.2 |                0.7 |
| Dungeon                 |    57.0 |          50.2 | **36.9** |      46.6 |     57.2 |       89.1 |           1.4 |                1.1 |
| Dungeon, level flags    |    57.3 |      **49.3** |     56.7 |      65.0 |     73.9 |        115 |           0.9 |                0.8 |
| Crowd                   | **102** |           105 |      149 |       211 |      229 |        372 |           0.7 |                0.5 |
| Tweens                  |     190 |           168 | **97.2** |       148 |      221 |        390 |           1.7 |                1.1 |
| Actor parts             |     325 |           241 | **86.1** |      92.1 |      164 |        271 |           2.8 |                2.6 |
| Actor parts, 12 kinds   |     304 |           230 | **80.2** |      97.4 |      282 |        466 |           2.9 |                2.4 |
| Squads                  |     267 |           245 |  **141** |       193 |      209 |        306 |           1.7 |                1.3 |
| Squads, 12 kinds        |     269 |           238 |  **147** |       202 |      982 |       1264 |           1.6 |                1.2 |
| Ownership               |     106 |          31.9 | **29.7** |      34.9 |     72.6 |        113 |           1.1 |                0.9 |
| Ownership, 12 kinds     |     105 |          33.2 | **32.2** |      39.3 |     73.5 |        116 |           1.0 |                0.8 |
| Inventory               |     271 |           256 |  **243** |       287 |      416 |        663 |           1.1 |                0.9 |
| Inventory, 12 kinds     |     316 |           295 |  **203** |       318 |     1249 |       1670 |           1.5 |                0.9 |
| Flock, fixed            |    1984 |          1812 |  **625** |       817 |     1608 |       2613 |           2.9 |                2.2 |
| Flock, settled          |    2022 |          1892 |  **638** |       830 |     1565 |       2591 |           3.0 |                2.3 |
| Flock, scattered        |    2006 |          1906 |  **650** |       828 |     1572 |       2641 |           2.9 |                2.3 |
| Scene graph, 1%         |    72.1 |          45.6 | **23.4** |      26.6 |     53.1 |       76.2 |           1.9 |                1.7 |
| Scene graph, 10%        |     588 |           372 |  **119** |       152 |      441 |        667 |           3.1 |                2.4 |
| Cold UI, headless       |    4.21 |      **2.34** |     3.92 |      6.71 |     12.1 |       21.1 |           0.6 |                0.3 |
| Cold UI, reactive       |    45.7 |          38.4 | **17.7** |      40.3 |     38.7 |       69.9 |           2.2 |                1.0 |
| Card table, headless    |     387 |           360 |  **139** |       181 |      393 |        588 |           2.6 |                2.0 |
| Card table, polled      |     625 |           587 |  **224** |       283 |      577 |        820 |           2.6 |                2.1 |
| Card table, reactive    |     936 |           915 |  **207** |       305 |      605 |        848 |           4.4 |                3.0 |
| Skirmish                |     876 |           406 |  **229** |       345 |      459 |        810 |           1.8 |                1.2 |
| Sandbox                 |     693 |           544 |  **172** |       232 |      391 |        581 |           3.2 |                2.3 |

## Same work

A port does the setup and the frame of its scenario file step by step: the same entities in the same order, the same reads and the same changes. No port skips, caches or repeats a step. Changes found during a walk are applied after it.

Every run checks this. Bevy and Flecs must end in the same state, native and in Wasm, and N-body, neighbors and scene graph also compare that state with Koota's. The other Koota runs assert the checks of their scenario file. Sine and cosine are computed as V8 computes them, so the last digit matches too.

Some differences remain, because the engines differ:

- **Targets in Flecs.** Entities with the same target share a table, so Flecs reads the target once per table in actor parts, squads and skirmish. The others read it for every entity. This favors Flecs with one kind. With 12 kinds each target needs up to 12 tables, which works against it. Keeping the relation out of the tables takes 0.53 to 1.04 times as long there, and 1.4 to 2.7 times with one kind.
- **Targets as data.** In flock and agent states Bevy and Flecs keep targets in a component, where Koota uses a relation. A Bevy relationship allows one target per entity. Flock as Flecs pairs takes 2.3 to 3.0 times as long.
- **Listeners.** Koota subscribes for each entity. Bevy and Flecs use a few observers for the whole world. Bevy has no event for a write, so its ports send one.
- **Lookups.** Bevy reads several components of another entity in one lookup in unit lookup, actor parts, neighbors and dungeon, where Koota makes one for each trait. Flecs does so in the first two.
- **Bookkeeping.** Only Bevy records when each component was last written.

## How each engine is asked

Each port uses the fastest documented form we measured for that work.

- **Koota** runs the scenario file unchanged on the production build. The plugin column is that file built by Vite with `koota()`. Storage is left to Koota.
- **Bevy** 0.20.1 keeps its queries between frames and reads other entities through them. Components that come and go use sparse sets. Walks use `for_each` in movement, particles, dungeon, actor parts, flock and squads, where it was faster, by up to 3.4 times. The others use a loop.
- **Flecs** 4.1, through `flecs_ecs` 0.2.2, uses cached queries and exclusive pairs, and spawns each entity in one step. In seven scenarios a flag or link that comes and goes stays out of the tables with `DontFragment`. The safety locks are off, as its README says to do for a release.

## Builds

Bevy and Flecs are compiled from one source for both targets, with full link time optimization, one codegen unit and no other flags. Wasm runs in Node, in the same V8 as Koota, and uses no SIMD, which the target leaves off by default. Native code does, which probably explains much of its lead on plain walks.

These are ordinary release builds. On four scenarios a Bevy build for the browser target with its default features was within 4% of this one. Flecs does not officially support the WASI target used here, and an Emscripten build was not tried.

## Method

- Every engine runs in a fresh process, one at a time, for the same number of frames. A run warms up for about 0.4 seconds of Koota's time and takes 32 samples of about 2 ms.
- A row runs in 5 blocks with the order of the engines rotated and reversed. Its time is the median of the 5 process medians.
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
