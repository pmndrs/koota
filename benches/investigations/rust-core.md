# Rust core vs Koota canary

## Application scenarios

Run `pnpm bench:ecs --against <checkout>` for the [comparison with Bevy ECS and Flecs](./ecs/comparison.md). It compares Koota TS and all-Rust Koota with scalar and SIMD-enabled builds of Bevy and Flecs. The native SIMD builds allow vectorization in both the core and the systems.

Use `pnpm bench:kernel --against <checkout>` for the core comparison. It runs the existing [scenarios](../scenarios/assumptions.md) with the same TypeScript systems, warmups and result checks on both cores. Unit lookup and tweens cover gameplay and UI work. Crowd stresses independent flags. Particles covers continuous spawning and destruction. The 40,000-body add/remove simulation below remains a stress test.

```sh
git fetch origin canary
git worktree add --detach ../koota-base origin/canary
pnpm bench:kernel --against ../koota-base --blocks 8 --no-save
```

To time one scenario and its individual systems, run `pnpm bench --kernel rust tweens --against ../koota-base`. Use `--kernel control` to run the TypeScript implementation of the kernel behind the same binding. Each checkout supplies its own scenario files. Check that they match when comparing revisions.

On December 19, 2026, [canary d675f025](https://github.com/pmndrs/koota/commit/d675f025a2894a0245fd6e62c6ea8b4cbf855e53) led on three of the four workloads. Only particles favored the Rust core. The table uses default storage and reports median microseconds per frame on an Apple M4 Pro with Node 24.18.0.

| Scenario                                                     | Work per frame                                                                    | Canary | Rust core in Wasm | TS control |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------- | -----: | ----------------: | ---------: |
| [Unit lookup](../scenarios/unit-lookup/unit-lookup.bench.ts) | Resolve 128 hits across 512 units, update two health values and toggle one shield |   3.20 |              4.68 |       4.76 |
| [Tweens](../scenarios/tweens/tweens.bench.ts)                | Start 32 animations, advance 256, finish 32 and draw 512 elements                 |   4.68 |              6.48 |       9.89 |
| [Crowd](../scenarios/crowd/crowd.bench.ts)                   | Change flags, move 512 agents and run three filtered walks                        |   3.26 |             11.89 |      19.37 |
| [Particles](../scenarios/particles/particles.bench.ts)       | Spawn 16, apply heat to eight, move and age the population, retire 16             |   3.80 |              2.86 |       4.27 |

Labs selected different batch sizes for particles and skipped that comparison. The table uses a separate run of the same frame functions with identical batches for every engine. Each of eight interleaved blocks used fresh processes, 8,192 warmup frames and 96 batches of 256 frames. The fastest core in each scenario led in all eight blocks. Entity values and tag memberships matched after 1, 64, 512 and 2,048 frames following each scenario's setup.

The Rust kernel supports numeric traits and tags. Dungeon needs tuple and object traits, and agent states needs relations. Those scenarios sit outside this comparison.

## Earlier stress tests

On December 18, 2026, [canary 5c414464](https://github.com/pmndrs/koota/commit/5c4144647084f313e7ba1c7ddff6fc3dc3cc063f) and the Rust prototype both ran the examples on dense archetype tables. With the same TypeScript systems, the Rust kernel took **17.8% less time for add/remove and 11.6% more for N-body**. Moving the systems into Rust reduced frame time by **70.9% and 44.7%** compared with canary.

The Rust kernel also led on spawning, reading new entities and replacing bodies during a walk. Canary led on moving an entity between tables by toggling a tag, individual entity access and the two-trait walk.

### Results

Average microseconds per warmed frame or batch on an Apple M4 Pro over eight Labs blocks. Lower is faster. The ratio divides the Rust core time with TypeScript by the canary time.

| Workload                                |  Canary | Rust core + TS | Rust time / canary | TS control | Rust core + Rust |
| --------------------------------------- | ------: | -------------: | -----------------: | ---------: | ---------------: |
| Add/remove frame, 40k bodies            |  361.29 |         297.09 |              0.82× |     441.46 |           105.21 |
| N-body frame, 1k bodies                 | 3110.00 |        3470.00 |              1.12× |    3480.00 |          1720.00 |
| Spawn with 5 traits and destroy, 10k    | 1070.00 |         915.82 |              0.86× |    1250.00 |                  |
| Spawn with values and destroy, 10k      | 1170.00 |         806.11 |              0.69× |    1120.00 |                  |
| Add and remove a tag, 10k               |  284.83 |         438.37 |              1.54× |     805.75 |                  |
| `has`, 10k                              |   12.69 |          38.12 |              3.00× |      38.06 |                  |
| `get`, 10k                              |   43.70 |          76.43 |              1.75× |      74.03 |                  |
| `set`, 10k                              |   45.71 |          53.49 |              1.17× |      53.59 |                  |
| `each` over 2 traits, 10k               |   12.27 |          14.53 |              1.18× |      14.88 |                  |
| Spawn, read `Added` and destroy, 1k     |  121.96 |          71.60 |              0.59× |     117.21 |                  |
| Replace every entity during a walk, 10k |  963.44 |         733.74 |              0.76× |    1290.00 |                  |

Labs reported ±1.0% median spread, about ±1.4% comparison resolution and 5.9% clock drift. The TS control varied by ±4.3% on add/remove and canary by ±5.4% on replacement. Canary's two-trait walk had a long tail, with 7.71 µs at the 75th percentile and 48.29 µs at the 99th.

### What changed in the Rust kernel

The previous run against this same canary used entity-indexed pages in both experimental engines. These are separate runs on the same machine. The differences include storage, iteration, tracking and deferred spawns.

| Frame      | Earlier Rust + TS | Dense Rust + TS | Earlier all Rust | Dense all Rust |
| ---------- | ----------------: | --------------: | ---------------: | -------------: |
| Add/remove |         433.15 µs |       297.09 µs |        336.93 µs |      105.21 µs |
| N-body     |           3.79 ms |         3.47 ms |          2.42 ms |        1.72 ms |

Dense walks bind columns once per table. The all-pairs loop no longer looks up an entity ID, page or occupied offset for every target. Individual lookups now have to resolve a table and row. A table tag change copies the surviving fields into another table and packs the vacated row. In the earlier run a tag change only updated membership and query lists.

### What changed on canary

A separate run alternated [the previous canary](https://github.com/pmndrs/koota/commit/6a7de319cf2bc7e919811b69fcfdd375cad1ed2c) and the merged build over eight blocks each. These are medians from that run. The averages in the engine comparison above come from a different run. Labs flagged 6.3% clock drift between paired blocks.

| Workload                            |    Before |     After | Change in median time |
| ----------------------------------- | --------: | --------: | --------------------: |
| Add/remove frame, 40k bodies        | 989.46 µs | 369.58 µs |                −62.6% |
| Spawn, read `Added` and destroy, 1k | 179.35 µs | 123.90 µs |                −30.9% |
| Spawn with values and destroy, 10k  |   1.43 ms |   1.17 ms |                −18.5% |

The [original investigation](./rust-core-analysis.md) found that canary checked all 40,000 bodies to initialize about 147 per frame. It can now skip unchanged blocks. In the 1,000-entity lifecycle case every entity is new, so there is still work to do for every match.

**Watch five-trait spawns with defaults.** Spawning and destroying 10,000 of them took 7.3% longer in the first comparison. A separate 16-block check with 0.1% paired clock drift measured 1.02 ms before and 1.08 ms after (+5.8%, 95% interval +1.4% to +8.4%). Labs classified that repeat as neutral at its 5% threshold. Both runs suggest some slowdown, but its size is uncertain.

N-body, tag changes, `has`, `get` and `set` were neutral. The change for replacement during a walk was inconclusive (+5.0%, 95% interval −1.9% to +10.4%). Labs skipped comparing `each` because its automatic batching differed across builds. With batching set the same on both sides, the 16-block check measured 7.58 vs 7.60 µs (+0.3%).

### What the comparison covers

Canary was compiled from a clean checkout with assertions off. The Rust core runs as WebAssembly. The TS control uses the same binding and memory layout with an engine written in TypeScript. Only the last column moves the simulation itself into Rust.

The kernels store numeric fields in dense tables, defer structural changes during walks and reuse destroyed IDs with a new generation. Each tracking reader uses event stamps and can skip unchanged blocks. The prototypes use explicit sparse storage and omit canary features such as automatic storage migration, relations and identifiers. The TS control shares the binding and table layout with the Rust engine. Internal collections and allocation strategies differ, so the timing gap includes those choices.

- Both simulations use seed 7 and fixed time steps. All four variants matched on all four checksum values after warmup. At 400 frames add/remove produced `[40000, -97601, -18602050, 420355]`. At 10 frames N-body produced `[1000, 41214, 3940, 187053]`.
- N-body uses the original all-pairs calculation. All implementations iterate dense tables. The central-mass tag uses sparse storage on all engines so the seeded initialization visits the same body first.
- In add/remove, all engines store the 100 random tags sparsely. In the earlier automatic-storage run on `6a7de319`, setup through the first frame took about 140 seconds. The next 419 frames combined took about 0.4 seconds. The default run reached the same 400-frame checksum. [Issue #474](https://github.com/pmndrs/koota/issues/474) includes a smaller reproduction and peak memory measurements. The table measures warmed frames.
- The earlier optional column arena depended on the old core storage. Its historical timings are in the [Wasm notes](../../packages/wasm/README.md#earlier-storage-experiments).

### Reproduce

Use Node 24.18.0 and Rust 1.97.1 with the `wasm32-unknown-unknown` target. In this worktree run `pnpm install` and `pnpm --filter @koota/wasm kernel`. For a local comparison with this worktree's core, run `pnpm bench rust-core --blocks 8 --no-save`.

To measure the same clean canary baseline, compile the pinned checkout into a separate benchmark directory. Run the investigation from this worktree so the kernel and the benchmark are available.

```sh
git worktree add --detach ../koota-canary-5c414464 5c414464
pnpm --dir ../koota-canary-5c414464 install --frozen-lockfile
pnpm --dir ../koota-canary-5c414464/packages/publish exec tsdown \
  --define.__KOOTA_ASSERTS__ false --out-dir "$PWD/benches/.labs/build/canary-5c414464" \
  --format esm --no-dts
(cd benches && KOOTA_BENCH_BUILD=.labs/build/canary-5c414464 KOOTA_BENCH_SIZE=app \
  pnpm exec labs rust-core --blocks 8 --no-save)
```
