# Table storage experiment

`table(trait(...))` opts a trait into packed storage. Each world groups entities by the exact set of wrapped traits they hold. The entity handle stays stable when a wrapped trait is added or removed. A sparse tag can enter or leave a query while its entity keeps the same row.

```ts
const Position = table(trait({ x: 0, y: 0 }))
const Velocity = table(trait({ x: 1, y: 2 }))
const Selected = trait()

world.query(Position, Velocity).each((p, v) => {
  p.x += v.x
  p.y += v.y
})
```

Flecs exposes table ranges for direct column iteration and specializes its C++ query iterator for components declared with `DontFragment`. Koota borrows the split between table and sparse iteration. Unwrapped Koota traits are entity-indexed and can change without moving the entity to another table. [Flecs queries](https://www.flecs.dev/flecs/Queries.html) · [Flecs component traits](https://www.flecs.dev/flecs/ComponentTraits.html#dontfragment-trait)

## Workloads

Each layout starts with 65,536 positioned entities. An odd stride assigns velocity to 8,192 of them in an order different from entity ID order. Layouts use identical entities, work and checksums.

- **Motion.** Each frame selects 32 movers, removes velocity from eight of them, updates the remaining 8,184 movers four times, then restores velocity and clears selection. All edits and four walks are timed. A snapshot checks membership, total motion and each mover's position against its spawn index.
- **Selection.** Each frame selects 256 scattered entities, sets a position field on each, walks the selection once, then removes all 256 tags. A snapshot checks that selection is empty and all 256 entities received the expected values.

- **Object iteration.** A steady query walks 8,192 entities, adding a scalar field to a property on a stored object. The checksum verifies every object after the timed walks.

The sparse layout uses ordinary traits throughout. The table layout wraps all three traits. The hybrid layout wraps position and velocity and keeps selection sparse. The split motion case wraps only position, so one loop reads columns from both storage systems.

## Measurements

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

## Iteration contract

`.each()` compiles the loop for the data that the callback reads. A sparse tag used as a filter contributes no data column. The sparse walker binds columns for runs of entity IDs on the same page. The table walker binds a packed chunk and increments row offsets as long as successive entries in the view match successive entities in the chunk. The mixed walker resolves table offsets by entity while keeping sparse and table columns bound to their current pages. This preserves view order, callback indices, change detection and deferred structural edits on each path.

`getPages()` returns native columns in storage order. Check `start` once per page to avoid loading offsets in a dense loop. The per-store indices always work. They can differ when mixing sparse and packed data or accessing retained values. Raw writes bypass change notifications. Finish the page walk before changing membership.

```ts
for (const {
  start,
  entities,
  stores: [p, v],
  indices: [pi, vi],
} of moving.getPages()) {
  if (start !== undefined) {
    const end = start + entities.length
    for (let row = start; row < end; row++) p.x[row] += v.x[row]
  } else {
    for (let i = 0; i < entities.length; i++) p.x[pi[i]] += v.x[vi[i]]
  }
}
```

## Implementation boundaries

- Koota keeps query membership per entity for subscriptions, change tracking and view order. For ordinary required and excluded table traits, raw pages cache matching tables and expose packed chunks directly. Sparse filters gather matching physical offsets. Removed values have separate retained pages so the live row can be reused immediately.
- The table wrapper accepts ordinary data traits and tags. Machine states and relation data use their existing storage. `getStore()` preserves entity indexing through a proxy for wrapped traits.
- Empty tables and their allocated pages remain available until world reset or destruction. Multi-trait adds can visit intermediate tables. These timings cover frame work after setup. Initial spawn cost, retained memory and workloads with many transient trait combinations were outside the measurements.

## Reproduce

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
