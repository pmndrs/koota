# Native comparison

The squads scenario from [`scenarios/squads`](../scenarios/squads/squads.bench.ts) written for Flecs 4.2.0 and Bevy ECS 0.20.1, to compare how each engine stores a relation beside its component data.

```sh
cd benches/native
cargo run --release
cargo run --release -- --large
```

`--large` matches `pnpm bench --size large`. The first build fetches the Flecs source with `curl` and needs a C++17 compiler.

## Reading the results

Compare each engine with itself first. These engines run native code and Koota runs JavaScript, so a time across engines mostly measures the language. Divide the relation rows by the field rows of the same engine to see what its relation storage costs.

| Squad by        | Storage                                                                       |
| --------------- | ----------------------------------------------------------------------------- |
| `relation`      | The default. Flecs gives each target its own tables. Bevy stores a component  |
| `dont-fragment` | Flecs only. The relation is kept outside the tables, the closest to Koota     |
| `field`         | The control. The squad is a plain field in the table, with no list of members |

The resupply part differs in the control. Without a list of members it walks all units once and looks up the squad of each.

## Keeping the engines equal

- Every engine runs the same transfers in the same order on one thread, and must reach the checksum the Koota scenario asserts after 96 frames.
- Each part is written the way the engine's own documentation suggests. Check that before reading a slow result as a cost of the storage.
