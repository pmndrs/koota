# Rust core gap analysis before the December 18 optimizations

Canary has since merged the [configured spawn](https://github.com/pmndrs/koota/pull/475), [tracked lifecycle](https://github.com/pmndrs/koota/pull/477) and [multi-trait `Added`](https://github.com/pmndrs/koota/pull/478) optimizations. See the [updated comparison](./rust-core.md) for measurements after the merges.

**The largest cost was finding new entities.** In the 40,000-body benchmark, about 147 bodies need initialization each frame. Canary `6a7de319` rechecked all 40,000. Extending the existing single-trait optimization to this query recovered roughly half a millisecond per frame in TypeScript.

This analysis uses canary `6a7de319` with assertions off. All prototype changes stayed in separate builds. The [automatic tag storage issue](https://github.com/pmndrs/koota/issues/474) affects startup. The timings here use the same explicitly sparse random tags and warmed simulations as the original comparison.

## A frame in pieces

Median microseconds per frame from five fresh processes per engine. Each ran 400 warmup frames and 1,200 measured frames. Each column is a separate median, so totals can differ by a microsecond. The time update rounded to zero.

| Engine with TypeScript systems | Find and initialize additions | Gravity | Move | Recycle and drain commands | Whole frame |
| ------------------------------ | ----------------------------: | ------: | ---: | -------------------------: | ----------: |
| Canary                         |                           604 |      54 |   55 |                        207 |         921 |
| Rust core                      |                            36 |     102 |  149 |                        140 |         425 |
| TS control                     |                            46 |     101 |  148 |                        182 |         476 |

The first phase costs canary 568 µs more than the Rust core. Faster dense walks save it 142 µs on gravity and movement. Recycling costs it another 67 µs. The TS control uses the kernel design and gets most of the same advantage in the first phase.

A sampled V8 profile attributed about 58% of the entire canary frame to consuming the tracking batch, including 41% in `matchesTerms`. These percentages overlap. The remaining initialization work includes random values, writes and about 1,393 tag addition attempts per frame.

### Why so many candidates

[Canary's reader](../../packages/core/src/query/tracking.ts) records additions and writes as stamps. Each reader remembers when it last reported each entity. A single tracked trait can skip blocks of 16 entities using existing summaries. Five tracked traits make `findOnlyTerm` return null. The reader walks the plain query's matching rows and calls [the general matcher](../../packages/core/src/query/matching.ts) for each one. Most rows fail on the first old stamp.

[The Rust kernel](../../packages/wasm/crates/kernel/src/world.rs) maintains per-query hit masks and a dense list as events arrive. `consume` swaps lists and clears the reported hits. This moves work to mutation time and uses additional per-query storage. Canary can keep its current read model and avoid inspecting most unchanged rows.

### What must stay correct

- An entity can acquire A, miss a read because B is absent, then acquire B. A usable test compares each required stamp with the reader's last report for that entity. Comparing every trait with the last global read loses partial matches.
- The prototype uses one required trait's existing block summaries. A change to any relevant term touches the corresponding block, so a late B can bring an older A back into consideration. It checks all required addition stamps before emitting a match.
- For a single matching table with few changes, it collects matching row numbers and orders them before delivery. This keeps seeded random values assigned to the same bodies after row swaps. Dense results use the candidate walk with preselected stamp tables. Mixed tracking groups, pairs and complex filters retain the general matcher.
- In this simulation only, `Added(Position), Velocity, Mass, Circle, Color` is enough because all five arrive together. It measured 371 µs per frame versus 903 µs for the original query in a separate five-process check. After an initial report, removing and re-adding only Position triggers this shortcut. The five-trait reader waits for the other additions. Keep the original benchmark to exercise that contract.

## Prototype results

Each row is a separate eight-block Labs run of the original add/remove workload in µs per frame. Compare the engines within a row. The query-only run had ±4.2% spread for Koota, so treat its small lead over Rust as approximate parity.

| Koota build                                     | Koota | Rust core + TS | TS control | Rust core + Rust systems |
| ----------------------------------------------- | ----: | -------------: | ---------: | -----------------------: |
| Clean canary                                    |   954 |            422 |        461 |                      324 |
| Multi-trait reader only                         |   439 |            466 |        504 |                      346 |
| Reader plus spawn and destroy shortcuts         |   373 |            422 |        463 |                      323 |
| Same shortcuts with tracked removal in a helper |   376 |            428 |        459 |                      322 |

The prototypes matched canary's four-part simulation checksums after both 400 and 1,600 frames. A seeded comparison of query output and event order also matched across table and sparse storage, independently consumed readers, filters, listeners and recycled IDs. The reader alone and the combined helper version each passed 541 core tests, including a new regression test for partial additions and row order. The prototypes still need wider performance coverage before adoption.

## Remaining structural costs

These are separate phase timings, in nanoseconds per entity. Each number is a median over five processes. Timers around phases and different warmup lengths make these diagnostics less suitable than Labs for overall engine rankings.

| Spawn 1,000, read `Added(A, B)`, destroy | Spawn | Consume and write | Destroy | Total |
| ---------------------------------------- | ----: | ----------------: | ------: | ----: |
| Canary                                   |    74 |                31 |      74 |   180 |
| Rust core + TS                           |    45 |                 4 |      40 |    89 |
| TS control                               |    60 |                 7 |      61 |   128 |
| Reader only                              |    77 |                11 |      73 |   161 |
| Reader and lifecycle helpers             |    60 |                11 |      55 |   126 |

In a separate single-trait check, the complete `Added(A), B` cycle was nearly flat at 152.6 ns per entity on canary and 153.4 ns with the reader patch.

**Spawn and destruction with tracking.** In this dense batch every entity really is new. The reader can save repeated term checks, but two thirds of the original gap is outside the read. [Placement](../../packages/core/src/archetype/move.ts) stages traits for publication, then [reconciliation](../../packages/core/src/query/reconciliation.ts) rediscovers what was added. [Destruction](../../packages/core/src/entity/destroy.ts) enters the cascade path even for an unwatched tracking query. Each tracked trait can then reach the same query again during eviction.

The prototype checks for ordinary table traits whose only observers are tracking readers without subscribers. It updates stamps directly on default spawn, releases the row and evicts the entity once per query on destroy. It keeps the general path for hooks, dependencies, watched queries and other effects. The original version slowed an untracked two-trait cycle from 63.0 to 66.3 ns. Moving the tracked removal into a helper narrowed that difference to 63.6 versus 64.9 ns in another run. Keep this change separate and measure the common untracked paths again.

**Spawn with values.** In the two-trait value case the canary spawn alone took 114 ns against Rust's 55 ns. Destruction was 30 ns for both. Plain default spawn cost about 28 ns for both. Reusing configured inputs still cost canary 105 ns. [Mixed placement](../../packages/core/src/entity/placement.ts) resolves duplicates and special traits, initializes values into temporary records, commits the row, then schedules reconciliation even when nobody observes a trait. The [kernel binding](../../packages/wasm/src/kernel/index.ts) stages numeric fields into reusable memory.

A one-line guard around `holdPlacedTrait` when `instance.quiet` reduced spawn from 110 to 86 ns and the complete cycle from 141 to 122 ns in isolation. Keep initialization before publication. Reading getters, defaults and numeric conversions can throw. A further experiment could reuse a flat staging buffer for ordinary numeric tuples while preserving evaluation order, first-config-wins semantics and cleanup on failure.

**Replacing every entity during a walk.** The diagnostic ran in 87 ns per entity on canary, 84 ns on the control and 56 ns on Rust. About 74% of canary samples were under [command draining](../../packages/core/src/command/buffer.ts), including the actual spawn, destroy and row compaction. Only about 12% were in the drain function itself. Canary reserves a handle immediately and publishes a spawn after the walk. The kernel publishes it immediately. Keep command ordering, stale-handle checks and subscriber visibility. This result alone gives little reason to change the queue.

**Smaller gaps.** The original tag pair cost about 30 ns on canary, 24 ns on Rust and 33 ns on the control. The tag had switched to sparse storage by the end of the first 10,000 pairs. A warmed pair avoids a table move. The `set` difference was about 0.8 ns per write. Both are lower priorities. For N-body the Rust core with TS was slower than canary. The all-Rust advantage there is in the numerical loop.

## Original recommendations

1. Extend the existing stamp reader for required multi-trait additions. Check sparse and dense changes, multiple archetypes, delayed additions, row order, independent readers and existing single-term performance.
2. Measure the quiet placement guard independently on value-heavy spawns. Include hooks and throwing initializers in correctness tests.
3. Keep the tracking-only lifecycle path experimental until ordinary spawn, destroy and replacement costs stay flat. Retain the general path for observable side effects.

The phase diagnostics used Node 24.18.0 on an Apple M4 Pro. Structural runs warmed up 900,000 entities and measured 2.2 million per process. Profiling runs were separate from timings. To repeat the frame comparison with a candidate build, use the [benchmark setup](./rust-core.md#reproduce) and narrow Labs to `--filter "add-remove,"`.
