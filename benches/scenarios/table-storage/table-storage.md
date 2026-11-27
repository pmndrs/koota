# Table storage experiment

`table(trait(...))` opts a trait into packed storage. Each world groups entities by the exact set of wrapped traits they hold. The entity handle stays stable when a wrapped trait is added or removed. A sparse tag can enter or leave a query while its entity keeps the same row.

```ts
const Position = table(trait({ x: 0, y: 0 }))
const Velocity = table(trait({ x: 1, y: 2 }))
const Selected = trait()

function integrate(p: { x: number; y: number }, v: { x: number; y: number }) {
  p.x += v.x
  p.y += v.y
}

world.query(Position, Velocity).each(integrate)
```

Flecs exposes table ranges for direct column iteration and specializes its C++ query iterator for components declared with `DontFragment`. Koota borrows the split between table and sparse iteration. Unwrapped Koota traits are entity-indexed and can change without moving the entity to another table. [Flecs queries](https://www.flecs.dev/flecs/Queries.html) · [Flecs component traits](https://www.flecs.dev/flecs/ComponentTraits.html#dontfragment-trait)

## Workloads

Each layout starts with 65,536 positioned entities. An odd stride assigns velocity to 8,192 of them in an order different from entity ID order. Layouts use identical entities, work and checksums.

- **Motion.** Each frame selects 32 movers, removes velocity from eight of them, updates the remaining 8,184 movers four times, then restores velocity and clears selection. All edits and four walks are timed. A snapshot checks membership, total motion and each mover's position against its spawn index.
- **Selection.** Each frame selects 256 scattered entities, sets a position field on each, walks the selection once, then removes all 256 tags. A snapshot checks that selection is empty and all 256 entities received the expected values.

- **Object iteration.** A steady query walks 8,192 entities, adding a scalar field to a property on a stored object. The checksum verifies every object after the timed walks.

The sparse layout uses ordinary traits throughout. The table layout wraps all three traits. The hybrid layout wraps position and velocity and keeps selection sparse. The split motion case wraps only position, so one loop reads columns from both storage systems.

## Initial page API measurements

Commit `fc6e2d8b` introduced native per-store indices and the dense range hint. The figures below measure that revision. The next section measures the subsequent `.each()` optimization with stable named callbacks.

Median microseconds per frame on an Apple M4 Pro with Node 24.14.0, macOS arm64, eight Labs blocks and assertions off. Each figure includes the structural edits described above.

| Workload                                                                | Sparse | Table | Hybrid | Split |
| ----------------------------------------------------------------------- | -----: | ----: | -----: | ----: |
| Motion, `.each()`                                                       |  254.8 | 253.1 |   98.3 | 435.7 |
| Motion, `getPages()` with a counted or shared-offset loop when possible |  100.9 |  43.9 |   33.7 | 242.7 |
| Motion, `getPages()` always loading one offset per store                |  102.2 |  53.4 |   44.0 |     — |
| Selection, `.each()`                                                    |   20.9 |  82.2 |   26.3 |     — |
| Selection, `getPages()`                                                 |   29.8 |  79.5 |   35.0 |     — |

Keeping both motion traits packed and selection sparse gave the shortest motion frame. Its counted loop took 33.7 µs against 44.0 µs when always reading both index arrays. The all-table motion callback showed about ±29% within-process variation. The small difference between that callback and the all-sparse callback is inconclusive. For 256 one-use selections, sparse `.each()` took 20.9 µs. Building raw pages for that selection raised the frame to 29.8 µs.

The object-and-column benchmark compares the same callback against the preceding prototype, `eb26c3ad`, in interleaved runs. Timings are median microseconds per 8,192-entity walk.

| Data read by `.each()`         | Previous | Specialized iterator | Change |
| ------------------------------ | -------: | -------------------: | -----: |
| Sparse object and scalar       |    12.90 |                 9.74 | −24.5% |
| Table object and scalar        |    39.60 |                21.01 | −46.9% |
| Table object and sparse scalar |    28.42 |                21.38 | −24.8% |

The existing 10k-entity sparse controls were neutral for two numeric traits. For eight alternating object and column traits, the specialized sparse walker reduced median time by 6.5% to 27.0% across tracked and untracked reads and writes.

In the interleaved numeric motion comparison, the new default `getPages()` reduced median frame time by 44.0% for sparse, 16.8% for table and 19.5% for hybrid. For split storage, the previous default translated entity offsets through proxies. Native per-store indexing took 249 µs against its 9.60 ms. All four numeric `.each()` comparisons were neutral. The existing steady 10k movement page loop went from 10.33 to 8.47 µs.

## Named callback throughput

The throughput control calls `moving.each(integrate)` with the same named function on every walk. It updates both position fields on 8,192 live entities and checks every result. The reference loops use exactly the same arithmetic on native columns. A separate control binds Koota's actual record cursors to the same consecutive rows and calls `integrate`. This isolates record access from locating each entity's row. The observer controls attach a change listener to either the read-only velocity or the written position and verify how many notifications are delivered.

Median microseconds per 8,192-entity walk in eight interleaved Labs blocks on the Apple M4 Pro with Node 24.14.0 and assertions off.

| Storage | Previous `.each()` | New `.each()` | Counted record cursors | Indexed pages | Counted pages |
| ------- | -----------------: | ------------: | ---------------------: | ------------: | ------------: |
| Sparse  |              12.10 |          7.96 |                   7.55 |         11.16 |          6.96 |
| Table   |              23.20 |          8.40 |                   7.60 |         11.43 |          6.95 |

The named callback is within 14% of a hand-written counted loop for sparse storage and 21% for packed storage. Both specialized walks beat the branch-free indexed page loop on this dense fixture.

For packed data, watching the untouched velocity took 25.19 µs. Watching position and delivering all 8,192 changes took 133.79 µs. The corresponding sparse times were 21.53 and 129.75 µs. Raw writes bypass detection and subscriber delivery. V8’s inlining trace confirmed that the named callback was inlined into both dense walkers.

For the structural motion workload, a query-order control uses the original entity sequence and reads the native sparse or table columns by physical address. It keeps callback order and skips record cursors. The page loop is free to group the same entities by physical location. Measuring both distinguishes the effect of storage order from the rest of the iterator.

Median microseconds per frame, including edits and four passes.

| Motion layout | Previous `.each()` | New `.each()` | Native columns in query order | Indexed pages | Best page loop |
| ------------- | -----------------: | ------------: | ----------------------------: | ------------: | -------------: |
| Sparse        |             242.77 |        245.21 |                        237.23 |        104.29 |         102.85 |
| Table         |             249.65 |        252.79 |                        250.21 |         54.90 |          45.57 |
| Hybrid        |             100.71 |         55.60 |                        237.48 |         46.01 |          35.12 |
| Split         |             405.48 |        413.75 |                        399.85 |        247.65 |         245.96 |

Keeping the motion fields packed and the selection tag sparse cut callback frame time from 100.71 to 55.60 µs. Labs classified the other three motion callbacks as neutral against the preceding commit. In the separate 256-entity selection control, sparse callback time was 21.45 µs before and 21.46 µs after. The object-and-scalar walk improved from 10.07 to 7.21 µs for sparse and from 21.35 to 7.25 µs for table. Labs reported CPU clock drift in this secondary run, so small differences there are inconclusive.

The page-order loop can walk packed motion columns consecutively even when selection churn rearranges the source query. For scattered sparse and split data, the hand-written query-order loop also pays for jumping between pages. On the hybrid frame, routing each row to a named callback took 108.92 µs. The portable indexed loop took 46.01 µs, so the public page API keeps the index arrays as its universal loop.

### Motion benchmark rerun

An interleaved run compared the same named movement callbacks on `fc6e2d8b` and `f1ee668a`. On the existing 10,000-entity sparse movement test, one `.each(integrate)` pass fell from 14.63 to 9.68 µs. The counted page loop took 8.50 µs. The structural fixture measures whole frames, including four movement passes and the selection and velocity edits.

| Structural motion layout | Previous `.each()` | New `.each()` | Indexed pages | Specialized page loop |
| ------------------------ | -----------------: | ------------: | ------------: | --------------------: |
| Sparse                   |             247.33 |        250.31 |        106.04 |                102.56 |
| Table                    |             259.44 |        260.81 |         57.15 |                 45.64 |
| Hybrid                   |             102.06 |         56.58 |         47.49 |                 35.29 |
| Split                    |             400.85 |        415.13 |        249.75 |                250.29 |

Values are median µs per frame. Labs measured a 44.6% reduction for hybrid `.each()` and classified the other three structural layouts as neutral. CPU clock drift between paired blocks reached 7.4%, so small differences are inconclusive.

An untimed replay counted consecutive physical rows in query order. On frame 256, after selection had visited every mover once, the 8,184 matching entities occupied eight consecutive ranges across eight pages with a sparse selection tag. Wrapping the tag in `table()` split the same query order into 6,361 ranges across nine pages. Raw page iteration can still visit those nine pages in physical order.

### Steady motion over 10,000 entities

Each Labs iteration adds velocity to position once for all 10,000 entities. Setup spawns the entities before timing and membership stays fixed. The same named callback runs for both storage layouts.

| Storage | `.each(integrate)` | Counted `getPages()` |
| ------- | -----------------: | -------------------: |
| Sparse  |            9.42 µs |              8.23 µs |
| Table   |            9.92 µs |              8.15 µs |

Times are the median of eight fresh-process block medians on an Apple M4 Pro with Node 24.14.0. All cases produced the expected checksum of 49,995,000.

### Motion frames with zero, one and four passes

Labs timed complete frames with the same edits and a different number of movement passes. Each layout has one edits-only control. All cases use the same 65,536 starting entities, the same rotating selection and velocity edits, and the same named motion callback. Each snapshot checks membership and motion for the specified number of passes.

Median of eight fresh-process block medians in µs per complete frame on the M4 Pro with Node 24.14.0.

| Layout and loop    | Edits only | Edits + 1 pass | Edits + 4 passes |
| ------------------ | ---------: | -------------: | ---------------: |
| Hybrid `.each()`   |       4.90 |          28.29 |            52.85 |
| Hybrid tuned pages |       4.90 |          12.52 |            32.79 |
| Table `.each()`    |      13.84 |          70.88 |           252.71 |
| Table tuned pages  |      13.84 |          22.12 |            43.29 |

Subtracting the hybrid edits-only median from the one-pass median estimates 23.39 µs for the first callback pass and 7.62 µs for pages. Subtracting the one-pass median from the four-pass median and dividing by three estimates 8.19 and 6.76 µs per subsequent pass. Those differences are estimates from independently timed workloads. Labs flagged substantial within-process variation for all-table `.each()` (±26% for one pass and ±29% for four).

### Motion with unrelated table edits

One separate entity toggles a tag before every walk of 8,192 packed movers. The movers keep the same query membership and physical rows. Labs compared the chunk-aware range cache with `79c282f3` using identical fixtures, eight interleaved blocks per revision on an Apple M4 Pro, and Node 24.14.0.

| Timed work                 | Previous median | New median |
| -------------------------- | --------------: | ---------: |
| Sparse tag edit and motion |         8.15 µs |    8.21 µs |
| Table tag edit and motion  |        22.85 µs |    8.51 µs |
| Table tag edit alone       |       130.97 ns |  131.37 ns |

The 10,000-entity steady benchmark now checks both coordinates of each original entity against its spawn index and the number of completed passes. Disabling the movement callback made Labs reject both sparse and table results.

The eight-block comparison flagged the single-pass hybrid page frame at 12.91 to 13.79 µs. An isolated 16-block comparison of the same case measured 13.02 to 12.58 µs, which Labs classified as neutral. Overall, Labs classified one comparison as faster, one as slower and 17 as neutral in the eight-block run.

## Iteration contract

`.each()` compiles the loop for the data that the callback reads. A sparse tag used as a filter contributes no data column. The sparse walker binds columns for runs of entity IDs on the same page. The table walker binds a packed chunk and increments row offsets as long as successive entries in the view match successive entities in the chunk. The mixed walker resolves table offsets by entity while keeping sparse and table columns bound to their current pages. For ordinary queries with long consecutive runs, the iterator caches the page and row ranges in query order. A query membership change invalidates its ranges. A packed walk can reuse its ranges after other table edits as long as the chunks it reads have kept their rows. Tracked walks use the same addresses and collect change records before deferred edits apply. Nested walks borrow independent records.

`getPages()` returns native columns in storage order. The per-store indices work for every page. A defined `start` gives the first physical row of a consecutive range for consumers that specialize a counted loop. The index arrays can differ when mixing sparse and packed data or accessing retained values. A first read inside a deferred scope can gather entity offsets. The next read outside that scope can use native chunks again. Raw writes bypass change notifications. Finish the page walk before changing membership.

```ts
for (const {
  stores: [p, v],
  indices: [pi, vi],
} of moving.getPages()) {
  for (let i = 0; i < pi.length; i++) {
    p.x[pi[i]] += v.x[vi[i]]
  }
}
```

## Implementation boundaries

- Koota keeps query membership per entity for subscriptions, change tracking and view order. For ordinary required and excluded table traits, raw pages cache matching tables and expose packed chunks directly. Sparse filters gather matching physical offsets. Removed values have separate retained pages so the live row can be reused immediately.
- The table wrapper accepts ordinary data traits and tags. Machine states and relation data use their existing storage. `getStore()` preserves entity indexing through a proxy for wrapped traits.
- Empty tables and their allocated pages remain available until world reset or destruction. Multi-trait adds can visit intermediate tables. These timings cover frame work after setup. Initial spawn cost, retained memory and workloads with many transient trait combinations were outside the measurements.

## Reproduce

The initial page API measurements use `fc6e2d8b` as the candidate. Run these commands from a checkout of that revision.

```sh
pnpm bench '@table-storage' -n storage-specific-iteration
```

For interleaved comparisons, create a checkout of the preceding prototype and give it the same object iteration fixture.

```sh
git worktree add --detach ../table-storage-shared-indices eb26c3ad
cp benches/scenarios/table-storage/object-iteration.bench.ts ../table-storage-shared-indices/benches/scenarios/table-storage/
pnpm bench --against ../table-storage-shared-indices '@table-objects @query-accessor' -n storage-walker-control
pnpm bench --against ../table-storage-shared-indices '@table-motion @table-split @movement' -n native-pages-control
```

To compare the 10,000-entity steady motion layouts and the structural motion frames by pass count, run these commands.

```sh
pnpm bench '@movement' --blocks 8 -n steady-motion-labs
pnpm bench '@motion-passes' --blocks 8 -n motion-labs-pass-counts
```

For the named callback comparison, run from the current experiment branch. Copy the current fixtures to the comparison checkout of `fc6e2d8b`.

```sh
git worktree add --detach ../each-named-base fc6e2d8b
cp benches/warm-walks.ts ../each-named-base/benches/
cp benches/api/query/query-walk.bench.ts ../each-named-base/benches/api/query/
cp benches/scenarios/table-storage/*.bench.ts ../each-named-base/benches/scenarios/table-storage/
pnpm bench --against ../each-named-base '@each-throughput @table-motion @table-split' -n named-iteration-final
pnpm bench --against ../each-named-base '@table-selection @table-objects' -n named-iteration-controls
pnpm bench --against ../each-named-base '@movement @table-motion @table-split' -n motion-named-frame
```

For the change to packed range invalidation, compare against the preceding implementation with identical benchmark fixtures.

```sh
git worktree add --detach ../motion-cache-base 79c282f3
cp benches/api/query/query-walk.bench.ts ../motion-cache-base/benches/api/query/
cp benches/scenarios/table-storage/each-throughput.bench.ts ../motion-cache-base/benches/scenarios/table-storage/
pnpm bench --against ../motion-cache-base '@unrelated-motion @movement @motion-passes' --blocks 8 -n scoped-motion-cache
```
