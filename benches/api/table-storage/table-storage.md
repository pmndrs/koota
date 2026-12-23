# Table storage experiment

`trait(..., { storage: 'table' })` opts a trait into packed storage. Each world groups entities by the exact set of table traits they hold. The entity handle stays stable when a table trait is added or removed. A sparse tag can enter or leave a query while its entity keeps the same row.

```ts
const Position = trait({ x: 0, y: 0 }, { storage: 'table' })
const Velocity = trait({ x: 1, y: 2 }, { storage: 'table' })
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

The sparse layout uses sparse storage throughout. The table layout gives all three traits table storage. The hybrid layout gives position and velocity table storage and keeps selection sparse. The split motion case gives only position table storage, so one loop reads columns from both storages.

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

An untimed replay counted consecutive physical rows in query order. On frame 256, after selection had visited every mover once, the 8,184 matching entities occupied eight consecutive ranges across eight pages with a sparse selection tag. Giving the tag table storage split the same query order into 6,361 ranges across nine pages. Raw page iteration can still visit those nine pages in physical order.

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

## Table order walks

This revision gives an entity one row for all its table traits, drops retained values and per-trait row maps, and lets a query name the tables that hold exactly its entities. `.each()` then walks those tables chunk by chunk instead of following the query's list. Labs compared it with `cd78b236` in interleaved blocks on the M4 Pro with Node 24.14.0 and assertions off. Times are medians in µs.

| Workload                            | Previous |    New | Change |
| ----------------------------------- | -------: | -----: | -----: |
| Motion frame, table `.each()`       |   253.71 |  46.55 | −81.6% |
| Motion frame, table `getPages()`    |    43.80 |  40.58 |  −7.8% |
| Motion frame, hybrid `.each()`      |    52.58 |  39.73 | −24.5% |
| Motion frame, hybrid `getPages()`   |    34.51 |  33.63 |  −0.7% |
| Motion frame, sparse `.each()`      |   245.54 | 242.69 |  −0.7% |
| Split motion, `.each()`             |   399.67 | 414.65 |  +8.0% |
| Split motion, `getPages()`          |   245.52 | 205.38 | −16.2% |
| Selection, table `.each()`          |    82.54 |  71.12 | −15.3% |
| Selection, table `getPages()`       |    83.98 |  68.96 | −19.8% |
| Selection, sparse `.each()`         |    21.00 |  21.41 |  +2.0% |
| Table motion, one pass after edits  |    72.02 |  20.00 | −72.0% |
| Hybrid motion, one pass after edits |    28.44 |  13.17 | −53.6% |
| Table edits only                    |    13.82 |  11.11 | −19.4% |
| One table tag toggle (ns)           |      130 |    100 | −24.1% |
| Steady 10k, sparse `.each()`        |     9.61 |   9.62 |  +0.2% |
| Steady 10k, table `.each()`         |    10.15 |  10.08 |  −0.7% |
| Steady 8,192, table `.each()`       |     8.25 |   8.25 |   0.0% |
| Object and scalar, split `.each()`  |    21.66 |  22.28 |  +2.8% |

Labs called the split `.each()` and the object split rows inconclusive and every other row above faster or neutral. Split `.each()` read between +1% and +8% slower in four runs without a verdict. The all-table motion callback no longer depends on query order, so its ±26% to ±29% within-process variation is gone.

Three findings shaped the generated code and the page object.

- Guarding a row page with `ids && ids[off]` made the mixed walk 19% slower than `ids?.[off]`.
- Sparse, chunk and gathered pages list their fields in one order with `count` last. With `count` between the older fields the sparse counted loop read 6% to 21% slower.
- A hand loop that calls a callback with record cursors read 18% to 21% slower when bounded by `start + page.count` than by `(start + page.count) | 0`. Loops over raw columns showed no difference.

## One row move per spawn and destroy

A spawn with several table traits now places its row once, in the table of all of them, and the adds that follow write in place. A destroy keeps its row until the entity's last table trait has left and then removes it once. Before this each table trait moved the row by itself, copying everything the entity already held and creating a table for every prefix of the trait list.

While a row is part way, it sits in a table wider than the traits its entity holds. One row is in transit at a time and only its own spawn or destroy finishes the move. A second spawn or destroy that starts meanwhile moves its row a trait at a time. If an add throws, the row settles with the world in the table of the traits its entity did receive. No existing row moves while a walk or a deferred scope is active.

A hook can run while a structural change is being applied, before every query has caught up with it. Tables are treated as exact only when no change is being applied and no row is in transit, so walks and pages from hooks go entity by entity.

Labs compared the same tree with and without the change, six interleaved blocks, medians in µs per 1,000 entities with five traits.

| Storage | Per-trait moves | One move | Change |
| ------- | --------------: | -------: | -----: |
| Table   |          789.15 |   365.21 | −53.8% |
| Sparse  |          198.10 |   199.04 |  +1.2% |

The existing spawn, destroy and selection benchmarks were neutral.

## Contract

Query owns matching, storage owns rows and view owns walking.

- **Storage.** An entity has one row, shared by every table trait it holds. Adding or removing a table trait moves the row to the table for the new set, and the last row of the old table fills the gap. Storage reports rows as runs, each a page, a first row and a count. It reads no query. A table trait keeps no value after removal or destroy.
- **Query.** A query decides which tables satisfy its required and excluded table traits. Its other terms can only narrow that match, so once a change has been applied in full those tables hold exactly its entities when their rows count the same as its members. When a few rows are outside the query, such as excluded entities, it steps over them. Past one row in sixteen it walks by entity. It promises no order.
- **View.** `.each()` asks its query for runs and walks them, in table order. Without runs it walks the query's list and looks up each entity's row. A selection that also reads traits stored by entity id keeps those columns bound per entity page. The callback index counts visits. Storage writes the source that finds a record, and the view only names its locals.

`getPages()` returns one page per run. A run that covers its chunk borrows the chunk's own entity list and counts its rows in `count`. A run that steps around other rows copies its stretch of the list. A query without runs, or a selection that mixes storages, is gathered entity by entity into pages with index arrays. `start` is defined when every store holds the page in consecutive rows.

```ts
for (const {
  stores: [p, v],
  indices: [pi, vi],
  count,
} of moving.getPages()) {
  for (let i = 0; i < count; i++) {
    p.x[pi[i]] += v.x[vi[i]]
  }
}
```

A page is valid until the next structural change. Inside a deferred scope adds, removes and destroys wait, and a spawn appends past `count`, so pages and walks keep their rows for the whole scope. Raw writes bypass change notifications.

## Open boundaries

- `entity.add(A, B)` and `entity.remove(A, B)` still move the row once per table trait. Only spawn and destroy move it once.
- A walk hands an entity that lacks an optional table trait a spare row in chunk 0, at the offset of its own row. Entities at the same offset in different chunks share it, so a write to it can be seen by another entity.
- A new chunk allocates full columns of 1024 rows for every trait of its table, and empty tables keep their chunks until the world resets.
- `getStore()` throws for a table trait and is deprecated.
- A query narrowed by a sparse term, such as a tag most entities lack, never gets runs. Only a table trait splits tables.

## Run the current benchmarks

Run `pnpm bench api/table-storage` from the repository root. For a comparison, keep the same fixtures at the same paths in both checkouts. Labs uses the file path as part of each benchmark's identity.

## Reproduce the historical measurements

The measurements above used the original commits from before the rebase and squash of [#415](https://github.com/pmndrs/koota/pull/415). These steps require a clone that still has that history. The original fixtures use `getPages()` and live in `benches/scenarios/table-storage/` on both sides of each comparison.

Run the blocks in order, starting from the repository root. The first block creates a separate worktree for the candidate with the initial page API.

```sh
git worktree add --detach ../table-storage-replay fc6e2d8b
cd ../table-storage-replay
pnpm install --frozen-lockfile
pnpm bench '@table-storage' -n storage-specific-iteration
```

For interleaved comparisons, create a checkout of the preceding prototype and give it the same object iteration fixture.

```sh
git worktree add --detach ../table-storage-shared-indices eb26c3ad
cp benches/scenarios/table-storage/object-iteration.bench.ts ../table-storage-shared-indices/benches/scenarios/table-storage/
pnpm bench --against ../table-storage-shared-indices '@table-objects @query-accessor' -n storage-walker-control
pnpm bench --against ../table-storage-shared-indices '@table-motion @table-split @movement' -n native-pages-control
```

For the named callback comparison, use the fixtures from `e2d992a2` on both sides. This commit adds the movement benchmark changes to the implementation from `f1ee668a`.

```sh
git switch --detach e2d992a2
git worktree add --detach ../each-named-base fc6e2d8b
cp benches/warm-walks.ts ../each-named-base/benches/
cp benches/api/query/query-walk.bench.ts ../each-named-base/benches/api/query/
cp benches/scenarios/table-storage/*.bench.ts ../each-named-base/benches/scenarios/table-storage/
pnpm bench --against ../each-named-base '@each-throughput @table-motion @table-split' -n named-iteration-final
pnpm bench --against ../each-named-base '@table-selection @table-objects' -n named-iteration-controls
pnpm bench --against ../each-named-base '@movement @table-motion @table-split' -n motion-named-frame
```

The 10,000-entity steady motion layouts and the structural motion frames by pass count are available together at `79c282f3`.

```sh
git switch --detach 79c282f3
pnpm bench '@movement' --blocks 8 -n steady-motion-labs
pnpm bench '@motion-passes' --blocks 8 -n motion-labs-pass-counts
```

For the change to packed range invalidation, compare against the preceding implementation with identical benchmark fixtures.

```sh
git switch --detach cd78b236
git worktree add --detach ../motion-cache-base 79c282f3
cp benches/api/query/query-walk.bench.ts ../motion-cache-base/benches/api/query/
cp benches/scenarios/table-storage/each-throughput.bench.ts ../motion-cache-base/benches/scenarios/table-storage/
pnpm bench --against ../motion-cache-base '@unrelated-motion @movement @motion-passes' --blocks 8 -n scoped-motion-cache
```
