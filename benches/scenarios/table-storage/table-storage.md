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

The design borrows packed columns, cached table matches and transitions between tables from Flecs. Koota's unwrapped traits remain entity-indexed and leave table membership unchanged. Flecs distinguishes this behavior from its ordinary `Sparse` component trait. [Flecs component traits](https://www.flecs.dev/flecs/ComponentTraits.html) · [Flecs queries](https://www.flecs.dev/flecs/Queries.html)

## Workloads

Each layout starts with 65,536 positioned entities. An odd stride assigns velocity to 8,192 of them in an order different from entity ID order. Layouts use identical entities, work and checksums.

- **Motion.** Each frame selects 32 movers, removes velocity from eight of them, updates the remaining 8,184 movers four times, then restores velocity and clears selection. All edits and four walks are timed. A snapshot checks membership, total motion and each mover's position against its spawn index.
- **Selection.** Each frame selects 256 scattered entities, sets a position field on each, walks the selection once, then removes all 256 tags. A snapshot checks that selection is empty and all 256 entities received the expected values.

The sparse layout uses ordinary traits throughout. The table layout wraps all three traits. The hybrid layout wraps position and velocity and keeps selection sparse. The split motion case wraps only position, so one loop reads columns from both storage systems.

## Measurements

Average wall time per frame in microseconds, from eight fresh Labs runs on an Apple M4 Pro, Node 24.14.0, macOS arm64, with publish-build inlining and assertions off.

| Timed work                       | Sparse | Table | Hybrid |
| -------------------------------- | -----: | ----: | -----: |
| Motion via `.each()`             |  255.6 | 239.6 |   99.8 |
| Motion via `getPages()`          |  196.9 |  56.2 |   45.9 |
| Selection churn and point writes |   21.0 |  86.5 |   25.7 |

In this motion workload, putting both numeric traits in a table and leaving selection sparse gave a 2.56× speedup for `.each()` and 4.29× for raw pages over all-sparse. The all-table `.each()` samples varied by about ±28% within a process. That small apparent advantage over sparse needs more evidence. On the short selection workload, sparse was fastest. Putting the selection tag in the table made the frame 4.13× as expensive as all-sparse.

| Motion with table position and sparse velocity       | µs/frame |
| ---------------------------------------------------- | -------: |
| `.each()`                                            |    426.6 |
| `getPages()`, shared indices and translated columns  |  9,213.1 |
| `getPages({ indices: 'per-store' })`, native columns |    466.9 |

Separate offsets made the split raw loop about 20× faster than translated columns. The cost of regrouping pages after structural edits still put it close to `.each()` and well above the 45.9 µs hybrid loop. For this workload, keeping the fields updated together in the same table had the largest effect.

Interleaved comparisons with canary classified all three existing 10k movement controls and all four tag-transition controls as neutral. These controls use ordinary sparse traits throughout. Labs recorded an overall comparison resolution of about ±1.9% in the layout experiment.

## Implementation boundaries

- Koota still maintains query membership per entity for subscriptions, change tracking and view order. For ordinary required and excluded table traits, `getPages()` can cache matching tables and expose their packed columns directly. Sparse filters can still gather matching physical offsets. Removed values use separate retained pages so a moved row can be reused immediately.
- `.each()` preserves callback indices and view order. When the next entity in the view occupies the next physical row, the walker keeps its columns bound. Selection churn on a table-backed tag can disrupt that order even when a motion query continues to match the same entities.
- The existing raw-page API supplies one offset for every selected column. When selected data lives in different storage layouts, the prototype uses array proxies to translate the table columns. The experimental `getPages({ indices: 'per-store' })` groups matches by their physical pages and returns one typed offset array per store. Both column arrays are then native JavaScript arrays. `.each()` also resolves each layout directly. `getStore()` also exposes wrapped traits through an entity-indexed proxy.
- Empty tables and their allocated pages stay available for reuse until world reset or destruction. The timings cover frame work after setup. Retained memory, initial spawn cost and workloads with many transient combinations still need measurement. Multi-trait adds can visit intermediate tables. The wrapper currently accepts ordinary data traits and tags. Machine states and relation data use their existing storage.

For a loop reading a packed position and a sparse velocity, the offset arrays follow the store order.

```ts
for (const {
  stores: [p, v],
  indices: [pi, vi],
} of moving.getPages({ indices: 'per-store' })) {
  for (let i = 0; i < pi.length; i++) {
    p.x[pi[i]] += v.x[vi[i]]
    p.y[pi[i]] += v.y[vi[i]]
  }
}
```

## Reproduce

```sh
pnpm bench '@table-storage' -n table-storage-final
```

The two controls compare the ordinary sparse path against a checkout of the starting commit, `ae08d1cc`. Set the checkout path to suit the local worktree layout.

```sh
pnpm bench --against ../bench-base '@movement' -n table-storage-final-sparse-control
pnpm bench --against ../bench-base '@query-transitions' -n table-storage-transition-control
```
