# Native comparison

The scenarios [movement](../scenarios/movement/movement.bench.ts), [actor parts](../scenarios/actor-parts/actor-parts.bench.ts), [squads](../scenarios/squads/squads.bench.ts), [inventory](../scenarios/inventory/inventory.bench.ts) and [ownership](../scenarios/ownership/ownership.bench.ts) written for Flecs 4.2.0 and Bevy ECS 0.20.1, to compare what relations and fragmentation cost each engine. See [what each scenario covers](../scenarios/assumptions.md#what-each-scenario-covers) for what each one is for.

```sh
cd benches/native
cargo run --release
cargo run --release -- inventory
cargo run --release -- --large
```

`--large` matches `pnpm bench --size large`. The first build fetches the Flecs source with `curl` and needs a C++17 compiler.

## Reading the results

Compare each engine with itself first. These engines run native code and Koota runs JavaScript, so a time across engines mostly measures the language. Divide the relation rows by the field rows of the same engine to see what its relation storage costs, and the rows of 12 kinds by the rows of one to see what fragmentation costs.

| Held by         | Storage                                                                        |
| --------------- | ------------------------------------------------------------------------------ |
| `relation`      | The default. Flecs gives each target its own tables. Bevy stores a component   |
| `dont-fragment` | Flecs only. The relation is kept outside the tables, the closest to Koota      |
| `field`         | The control. The target is a plain field in the table, with no list of sources |

The control has no list to go from a target to its sources. Resupply in squads walks all units once and looks up the squad of each. Listing in inventory and ownership walks every item for each owner, so a relation can beat its control there.

## Keeping the engines equal

- Every engine makes the same changes in the same order on one thread, and must reach the checksum the Koota scenario asserts after 96 frames.
- Each part is written the way the engine's own documentation suggests. Check that before reading a slow result as a cost of the storage.
