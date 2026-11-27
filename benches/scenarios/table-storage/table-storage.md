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

### Where the motion frame spends its time

A separate diagnostic recorded timestamps before the frame, after the initial edits, after each of the four passes and after restoring the traits. Each row below is the arithmetic mean in µs over 12,288 measured frames, from six runs with 1,024 warmup frames and 2,048 measured frames apiece. The edits column includes both sets of edits. The intervals summed to the elapsed time on every individual frame. Each run passed the motion fixture's membership and position checks.

| Layout and loop    | Edits | First pass | Passes 2–4 combined | Whole frame |
| ------------------ | ----: | ---------: | ------------------: | ----------: |
| Hybrid `.each()`   |  6.92 |      22.24 |               24.80 |       53.95 |
| Hybrid tuned pages |  6.13 |       7.03 |               20.35 |       33.51 |
| Table `.each()`    | 15.51 |      54.37 |              161.72 |      231.60 |
| Table tuned pages  | 15.31 |       7.11 |               20.53 |       42.94 |

Rounding can leave a 0.01 µs difference in the totals. The earlier Labs table reports medians from a separate run. In this diagnostic, full-frame controls timed only at entry and exit averaged 51.86 and 33.83 µs for hybrid `.each()` and pages, and 235.25 and 42.07 µs for the all-table layout. In hybrid storage, the first-pass gap was 15.21 µs and later passes differed by 1.49 µs each. Subtracting that recurring difference leaves a first-pass premium of about 13.7 µs, or two thirds of the measured 20.44 µs frame gap.

## Iteration contract

`.each()` compiles the loop for the data that the callback reads. A sparse tag used as a filter contributes no data column. The sparse walker binds columns for runs of entity IDs on the same page. The table walker binds a packed chunk and increments row offsets as long as successive entries in the view match successive entities in the chunk. The mixed walker resolves table offsets by entity while keeping sparse and table columns bound to their current pages. For ordinary queries with long consecutive runs, the iterator caches the page and row ranges in query order. Structural changes invalidate the ranges. Tracked walks use the same addresses and collect change records before deferred edits apply. Nested walks borrow independent records.

`getPages()` returns native columns in storage order. The per-store indices work for every page. A defined `start` gives the first physical row of a consecutive range for consumers that specialize a counted loop. The index arrays can differ when mixing sparse and packed data or accessing retained values. Raw writes bypass change notifications. Finish the page walk before changing membership.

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
