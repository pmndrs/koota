# Scenario assumptions

Optimize first for hundreds of entities, small traits and automatic storage. At this scale, watch the fixed costs of inline queries, individual reads, flag changes and notifications.

A source survey of 36 public Koota apps (2026-11-29) found medians of 14 traits per app, two fields per trait and three traits at spawn. The sample skews small. Use 512 entities by default and `--size large` for scaling.

## Reading an axis

Each benchmark header states the assumption it protects and which axes it varies. Compare frame times at the same size, changing one axis at a time.

- **Data** is heavy above ten fields per entity. The share written per frame determines how hot it is.
- **Traits** are uniform or varied across entities, steady or dynamic over time.
- **Links** range from none to one parent to many neighbors. They can stay fixed or be rewired.
- **Projection** is headless, polled or reactive.

One kind and 12 kinds carry equal data per row to expose fragmentation. Compare relations with their own field or list controls. Those controls can change how the app finds entities.

## Writing a scenario

Write each step of a frame as a module-level `system()` that takes the scenario's state, and call the steps from a `frame` system. Systems give the world its rounds, which storage choices read. Read the state off the argument inside a walk, since a `const` captured by an inline callback is slower for every row.

## Investigating a regression

Start with the frame, then check the parts. Each runs in its own warmed world, so their times may not add up.

### Walks and reads

- **Movement** always runs three walks. A similar time increase with 1 in 16 moving and all moving suggests startup cost. A larger increase at 12 kinds suggests table switches.
- **Unit lookup** should stay level across kinds. It reads by entity without walking.
- **N-body** compares `each`, direct `tables()` access and a single table owned by the world. All three compute the same accelerations from the same positions.
- **Neighbors** compares `entity.get`, `world.get` and `view.get` with the same spatial index. The world owns the bucket and particle order tables. Both Neighbors and N-body recycle ids before timing so reads cannot rely on spawn order.

### Composition and storage

- **Particles** keeps row visits constant. Compare steady with dynamic for turnover, light with heavy for extra fields.
- **Agent states** separates tag and target edits (`change states`) from filtered walks (`count states`).
- **Dungeon** adds permanent flags to a mixed layout. A slowdown confined to that group points to static fragmentation.
- **Crowd** changes independent flags. **Tweens** adds and removes short-lived data. Compare automatic storage with both `@pinned` controls. If only automatic slows, check storage selection. Walk-only parts can retain the warmup layout.

### Relationships

- **Actor parts** separates following fixed parents from finding their children.
- **Squads** adds transfers. Compare steering and resupply with movement alone.
- **Ownership** should stay level across kinds in both directions. Only the field control scans every item.
- **Inventory** separates transfers, turnover, cascading destruction and listing.
- **Flock** keeps six neighbors per boid. At 512 entities, fixed, settled and scattered swap 0, 4 and 16 links per frame.
- **Nav mesh** searches a graph with data on its links while its tiles are replaced. `find routes` hops between entities, `move agents` reads one link per agent and `rebuild tiles` adds and drops links. A slowdown that the table control shares is not in the links.
- **Scene graph** edits 1% of nodes by default and 10% in the second group. Check `Changed` and subtree traversal. Descendant visits can overlap.

### Projection and whole apps

- **Card table** compares polling and reactive mounting with headless. **Cold UI** isolates delivery to a few listeners with subscriptions held fixed.
- **Skirmish** combines hot movement, targeting and turnover. **Sandbox** combines scattered reads, small queries and grid events in a mostly idle world. Profile the frame if focused scenarios stay flat.

## Before and after

```sh
pnpm bench scenarios/ --no-controls -n before
pnpm bench baseline before
# Apply the change.
pnpm bench scenarios/ --no-controls -n after
pnpm bench compare after
pnpm bench scenarios/crowd  # Include this scenario's controls.
```

See `benches/api` for relations with data and `Or`, `Added` and `Removed` queries. No benchmark covers `defer`.
