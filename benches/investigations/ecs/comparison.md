# Koota, Bevy ECS and Flecs on the scenarios

Every [application scenario](../../scenarios/assumptions.md) except nav mesh has a port to Bevy ECS and to Flecs in [src/bin](./src/bin), built as native code and as Wasm. Koota, Bevy Wasm and Flecs Wasm all run in V8. Times are µs per frame on one thread, from Koota canary `ad3bb846`.

Koota is timed twice. **Koota** is the scenario file as written. **Koota, plugin** is the same file built with Koota's Vite plugin, which compiles the systems.

| Koota's time as a multiple of | Koota, 512 | With the plugin, 512 | Koota, 16384 | With the plugin, 16384 | Rows the plugin build leads |
| ----------------------------- | ---------: | -------------------: | -----------: | ---------------------: | --------------------------: |
| Bevy                          |        2.8 |                  2.0 |          2.3 |                    1.7 |               1 and 4 of 38 |
| Bevy Wasm                     |        1.8 |                  1.3 |          1.6 |                    1.2 |             11 and 15 of 38 |
| Flecs                         |        1.1 |                  0.8 |          1.1 |                    0.8 |             27 and 25 of 38 |
| Flecs Wasm                    |        0.7 |                  0.5 |          0.7 |                    0.5 |             35 and 34 of 38 |

The multiples are geometric means over 38 rows. Below 1 Koota is faster. The last column counts rows at 512 and at 16384 entities.

- **JavaScript against Wasm.** With the plugin Koota takes 1.2 to 1.3 times as long as Bevy in Wasm and half as long as Flecs in Wasm.
- **Native code.** Bevy has the lowest time in 37 rows at 512 entities and 31 at 16384. In Wasm it takes 1.4 to 1.6 times as long as its native build, and Flecs 1.6 times.
- **The plugin** takes 26% to 30% off Koota's time. Reads by entity gain most: unit lookup takes 0.19 to 0.28 of its plain time, ownership 0.27 to 0.31, scene graph 0.34 to 0.41 and skirmish 0.43 to 0.46. N-body written with `each` takes three quarters of its plain time, which brings it level with `tables`. Neighbors does not change.

## Where the gaps are

Koota with the plugin as a multiple of Bevy, over both sizes:

| Work                                 | Scenarios                                                  |       Bevy |  Bevy Wasm |
| ------------------------------------ | ---------------------------------------------------------- | ---------: | ---------: |
| Traits and entities that come and go | Crowd                                                      | 0.6 to 0.7 | 0.4 to 0.5 |
|                                      | Agent states, tweens, dungeon, particles other than steady | 0.9 to 2.3 | 0.7 to 1.6 |
| Reads by entity                      | Unit lookup, ownership, neighbors                          | 0.9 to 2.0 | 0.7 to 1.4 |
| Plain walks                          | Movement, steady particles, N-body                         | 1.7 to 4.4 | 1.0 to 2.2 |
| Listing the sources of a target      | Actor parts, scene graph, squads, inventory                | 1.1 to 3.5 | 0.8 to 2.7 |
| Links between many entities          | Flock                                                      | 2.8 to 2.9 | 2.1 to 2.3 |
| Projection and listeners             | Cold UI                                                    | 0.6 to 2.1 | 0.4 to 0.9 |
|                                      | Card table                                                 | 2.1 to 3.3 | 1.6 to 2.3 |
| Whole games                          | Skirmish                                                   | 1.7 to 1.9 | 1.2 to 1.3 |
|                                      | Sandbox                                                    | 3.2 to 3.4 | 2.2 to 2.3 |

## 512 entities

| Scenario                | Koota | Koota, plugin |     Bevy | Bevy Wasm | Flecs | Flecs Wasm | Plugin ÷ Bevy | Plugin ÷ Bevy Wasm |
| ----------------------- | ----: | ------------: | -------: | --------: | ----: | ---------: | ------------: | -----------------: |
| Movement                |  1.40 |          1.23 | **0.37** |      0.84 |  0.42 |       0.78 |           3.4 |                1.5 |
| Movement, 12 kinds      |  1.67 |          1.44 | **0.48** |      0.92 |  0.68 |       1.15 |           3.0 |                1.6 |
| Movement, 1 in 16 moves |  0.25 |          0.15 | **0.03** |      0.07 |  0.12 |       0.21 |           4.4 |                2.2 |
| Unit lookup             |  2.87 |          0.55 | **0.47** |      0.67 |  1.82 |       2.70 |           1.2 |                0.8 |
| Unit lookup, 12 kinds   |  2.88 |          0.58 | **0.51** |      0.72 |  1.67 |       2.71 |           1.1 |                0.8 |
| N-body                  |   269 |           271 |  **160** |       266 |   173 |        298 |           1.7 |                1.0 |
| Neighbors               |   265 |           264 |  **145** |       193 |   294 |        395 |           1.8 |                1.4 |
| Particles               |  2.68 |          2.25 | **0.97** |      1.98 |  3.22 |       5.91 |           2.3 |                1.1 |
| Particles, steady       |  0.62 |          0.50 | **0.18** |      0.33 |  0.26 |       0.54 |           2.8 |                1.5 |
| Particles, heavy        |  3.05 |          2.58 | **1.32** |      2.64 |  5.22 |       9.72 |           2.0 |                1.0 |
| Particles, one kind     |  2.78 |          2.32 | **1.11** |      2.17 |  4.17 |       7.69 |           2.1 |                1.1 |
| Particles, 12 kinds     |  3.97 |          3.45 | **1.52** |      2.74 |  5.26 |       9.00 |           2.3 |                1.3 |
| Agent states            |  3.36 |          3.16 | **2.45** |      4.12 |  4.47 |       8.86 |           1.3 |                0.8 |
| Agent states, 12 kinds  |  3.37 |          3.19 | **2.56** |      4.20 |  5.04 |       9.56 |           1.2 |                0.8 |
| Dungeon                 |  2.61 |          2.15 | **0.98** |      1.37 |  1.97 |       3.37 |           2.2 |                1.6 |
| Dungeon, level flags    |  2.58 |          2.19 | **1.39** |      1.79 |  2.86 |       4.95 |           1.6 |                1.2 |
| Crowd                   |  3.03 |      **2.73** |     4.55 |      6.86 |  6.33 |       11.5 |           0.6 |                0.4 |
| Tweens                  |  4.44 |          3.48 | **2.40** |      3.78 |  7.06 |       12.3 |           1.4 |                0.9 |
| Actor parts             |  7.14 |          4.92 | **1.58** |      2.05 |  4.97 |       8.05 |           3.1 |                2.4 |
| Actor parts, 12 kinds   |  8.50 |          6.26 | **1.80** |      2.31 |  13.2 |       21.6 |           3.5 |                2.7 |
| Squads                  |  6.08 |          4.85 | **3.09** |      4.73 |  4.56 |       7.35 |           1.6 |                1.0 |
| Squads, 12 kinds        |  7.35 |          6.20 | **3.27** |      4.90 |  17.8 |       25.6 |           1.9 |                1.3 |
| Ownership               |  3.24 |          0.87 | **0.44** |      0.60 |  2.08 |       3.30 |           2.0 |                1.4 |
| Ownership, 12 kinds     |  3.26 |          0.88 | **0.58** |      0.77 |  2.08 |       3.29 |           1.5 |                1.1 |
| Inventory               |  6.72 |          6.38 | **4.11** |      8.08 |  8.10 |       13.7 |           1.6 |                0.8 |
| Inventory, 12 kinds     |  8.57 |          8.11 | **4.75** |      8.37 |  17.4 |       26.1 |           1.7 |                1.0 |
| Flock, fixed            |  57.7 |          53.4 | **19.2** |      24.9 |  49.7 |       56.1 |           2.8 |                2.1 |
| Flock, settled          |  60.3 |          55.6 | **19.4** |      25.4 |  50.6 |       56.2 |           2.9 |                2.2 |
| Flock, scattered        |  60.7 |          57.1 | **19.5** |      25.1 |  50.3 |       56.1 |           2.9 |                2.3 |
| Scene graph, 1%         |  1.89 |          0.78 | **0.54** |      0.65 |  0.88 |       1.55 |           1.5 |                1.2 |
| Scene graph, 10%        |  14.8 |          5.10 | **2.66** |      3.49 |  8.38 |       14.8 |           1.9 |                1.5 |
| Cold UI, headless       |  0.22 |          0.16 | **0.15** |      0.27 |  0.46 |       0.86 |           1.1 |                0.6 |
| Cold UI, reactive       |  1.46 |          1.20 | **0.70** |      1.50 |  1.35 |       2.51 |           1.7 |                0.8 |
| Card table, headless    |  8.13 |          7.58 | **3.16** |      4.47 |  9.97 |       16.5 |           2.4 |                1.7 |
| Card table, polled      |  12.6 |          11.6 | **4.40** |      6.51 |  15.1 |       23.2 |           2.6 |                1.8 |
| Card table, reactive    |  16.4 |          15.5 | **5.13** |      8.11 |  15.5 |       23.9 |           3.0 |                1.9 |
| Skirmish                |  27.8 |          11.9 | **6.37** |      8.86 |  13.7 |       24.1 |           1.9 |                1.3 |
| Sandbox                 |  15.4 |          11.4 | **3.41** |      5.27 |  9.46 |       15.1 |           3.4 |                2.2 |

## 16384 entities

| Scenario                |   Koota | Koota, plugin |     Bevy | Bevy Wasm |    Flecs | Flecs Wasm | Plugin ÷ Bevy | Plugin ÷ Bevy Wasm |
| ----------------------- | ------: | ------------: | -------: | --------: | -------: | ---------: | ------------: | -----------------: |
| Movement                |    48.8 |          45.9 |     19.9 |      28.9 | **17.7** |       24.9 |           2.3 |                1.6 |
| Movement, 12 kinds      |    52.2 |          47.1 |     20.8 |      30.1 | **19.4** |       27.3 |           2.3 |                1.6 |
| Movement, 1 in 16 moves |    3.25 |          2.98 | **0.68** |      1.64 |     0.72 |       1.40 |           4.4 |                1.8 |
| Unit lookup             |    93.2 |      **22.6** |     25.9 |      32.3 |     58.5 |       94.8 |           0.9 |                0.7 |
| Unit lookup, 12 kinds   |    96.0 |          26.6 | **26.0** |      33.7 |     58.4 |       95.1 |           1.0 |                0.8 |
| N-body                  |    4251 |          4256 | **2522** |      4165 |     2582 |       4346 |           1.7 |                1.0 |
| Neighbors               |   14457 |         14227 | **9264** |     11622 |    13291 |      18556 |           1.5 |                1.2 |
| Particles               |    82.3 |          69.2 | **32.9** |      62.7 |     97.5 |        182 |           2.1 |                1.1 |
| Particles, steady       |    14.9 |          12.8 |     7.05 |      10.2 | **6.26** |       11.9 |           1.8 |                1.3 |
| Particles, heavy        |    97.6 |          84.3 | **71.9** |      89.0 |      162 |        299 |           1.2 |                0.9 |
| Particles, one kind     |    85.6 |          72.2 | **42.1** |      71.2 |      127 |        238 |           1.7 |                1.0 |
| Particles, 12 kinds     |     106 |          92.0 | **49.9** |      92.7 |      143 |        255 |           1.8 |                1.0 |
| Agent states            |     105 |           102 | **81.7** |       137 |      144 |        282 |           1.2 |                0.7 |
| Agent states, 12 kinds  |     106 |           104 | **87.5** |       142 |      163 |        293 |           1.2 |                0.7 |
| Dungeon                 |    57.9 |          49.8 | **36.8** |      46.6 |     57.3 |       89.0 |           1.4 |                1.1 |
| Dungeon, level flags    |    58.2 |      **49.1** |     55.8 |      64.6 |     73.7 |        116 |           0.9 |                0.8 |
| Crowd                   | **101** |           106 |      148 |       210 |      235 |        376 |           0.7 |                0.5 |
| Tweens                  |     188 |           168 | **96.6** |       145 |      225 |        389 |           1.7 |                1.2 |
| Actor parts             |     314 |           237 | **85.6** |      90.9 |      165 |        272 |           2.8 |                2.6 |
| Actor parts, 12 kinds   |     302 |           231 | **79.4** |      96.4 |      282 |        466 |           2.9 |                2.4 |
| Squads                  |     264 |           239 |  **142** |       191 |      208 |        301 |           1.7 |                1.2 |
| Squads, 12 kinds        |     266 |           242 |  **145** |       200 |      977 |       1242 |           1.7 |                1.2 |
| Ownership               |     106 |          30.8 | **29.4** |      34.6 |     72.2 |        112 |           1.0 |                0.9 |
| Ownership, 12 kinds     |     107 |          33.5 | **32.1** |      38.8 |     72.0 |        115 |           1.0 |                0.9 |
| Inventory               |     266 |           254 |  **226** |       286 |      400 |        661 |           1.1 |                0.9 |
| Inventory, 12 kinds     |     309 |           294 |  **201** |       313 |     1339 |       1722 |           1.5 |                0.9 |
| Flock, fixed            |    1955 |          1773 |  **623** |       806 |     1584 |       2530 |           2.8 |                2.2 |
| Flock, settled          |    1963 |          1824 |  **639** |       820 |     1619 |       2589 |           2.9 |                2.2 |
| Flock, scattered        |    2002 |          1824 |  **652** |       821 |     1560 |       2568 |           2.8 |                2.2 |
| Scene graph, 1%         |    67.9 |          26.1 | **23.1** |      26.2 |     51.4 |       74.0 |           1.1 |                1.0 |
| Scene graph, 10%        |     579 |           202 |  **117** |       149 |      430 |        645 |           1.7 |                1.4 |
| Cold UI, headless       |    4.19 |      **2.34** |     3.87 |      6.62 |     11.9 |       20.7 |           0.6 |                0.4 |
| Cold UI, reactive       |    44.9 |          37.3 | **17.7** |      39.5 |     38.3 |       69.3 |           2.1 |                0.9 |
| Card table, headless    |     319 |           287 |  **139** |       180 |      382 |        575 |           2.1 |                1.6 |
| Card table, polled      |     508 |           478 |  **214** |       276 |      540 |        767 |           2.2 |                1.7 |
| Card table, reactive    |     680 |           656 |  **199** |       290 |      563 |        808 |           3.3 |                2.3 |
| Skirmish                |     870 |           397 |  **228** |       341 |      456 |        800 |           1.7 |                1.2 |
| Sandbox                 |     670 |           529 |  **164** |       226 |      387 |        576 |           3.2 |                2.3 |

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
- Flock and inventory at 16384 were timed again after other programs disturbed them. Flecs in inventory with 12 kinds still varied by up to 30% between runs.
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
