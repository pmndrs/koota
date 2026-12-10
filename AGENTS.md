<!-- managed:start -->

## Workspace Tools

- **Package Manager:** pnpm
- **Linter:** oxlint
- **Formatter:** prettier

### After Editing

✅ After editing files, check the types for errors and then format and lint only the files changed for the current task.

```sh
# Example
pnpm typecheck
# Run format and lint for only files modified
pnpm exec prettier --config .config/prettier/base.json --ignore-path .config/prettier/prettierignore --write src/App.tsx src/core/systems/move-entity.ts
pnpm exec oxlint src/App.tsx src/core/systems/move-entity.ts
```

❌ Avoid unless explicitly approved:

```sh
pnpm format
pnpm lint
```

<!-- managed:end -->

This monorepo uses `pnpm`.

**IMPORTANT:** Always use kebab-case for file names, even if it is not the usual convention.

The `skills/koota` directory contains a skill with reference documentation for the koota project. When updating the README, the skill should be updated as well to keep documentation in sync. Follow best practices for agent skills.

## Koota app conventions

### Domains

- Organize an app's source by domain. Introduce a domain when you can name the concept it owns, state its responsibility in one sentence, and explain what other domains can rely on. For example, `time` owns how elapsed time becomes a simulation delta.
- Express the contract in code. Traits describe state, actions expose commands, and systems expose work the schedule can order. Document assumptions such as units or update order where callers need them.
- Compose complex domains from simpler ones. Dependencies point toward the simpler domain. For example, motion reads the clock, and the clock works independently of motion. Coordinate peer systems in the schedule that runs them.
- Reserve `traits.ts` for imports and trait definitions. When a domain owns both state and scheduled work, put them in `traits.ts` and `systems.ts`, even if each file is short. Inline simple one-use setup, such as allocating a buffer, where its inputs are known.
- Give a nested concept its own named file when it becomes substantial, and a subdirectory when it has supporting pieces of its own.
- Define actions with `createActions`. Let the group supply the noun and the method describe the operation, as in `bodyActions(world).initialize()` or `repulsorActions(world).spawn(position)`. Call an action directly when a wrapper would only forward the call.

### Frontends and schedules

- Define `createWorld()` with initial singleton traits in `src/world.ts`. Initialize domains during setup. Keep public exports in `src/index.ts`.
- In React frontends, create the world at module scope. Mount `Startup` inside `WorldProvider` to create the initial state in an effect and clean up what it creates on unmount.
- The app runs without a frontend. Export `schedule` and `runSchedule(world, now)` from `src/schedule.ts`, and run them on a timer in `src/headless.ts`. Update the clock before systems that read its delta, and take the time from the caller so it can be synthetic.
- A frontend projects the world and hosts input. Put each under `src/frontends/<name>/`, with `main.ts` or `main.tsx` beside `schedule.ts`. Put files that several frontends share directly in `src/frontends/`. Code outside `src/frontends/` never imports from it.
- Each frontend extends the app's schedule with its own systems. Import it as `appSchedule`. See the [N-body Three schedule](examples/n-body/src/frontends/three/schedule.ts).
- Translate device events into actions in the frontend, using the app's own units. A script can then send the same input.
- Keep renderer setup, uploads, and draw calls in the frontend. Keep shared logic in its domain under `src/`.
- Put modules that several examples use in `examples/modules/`, such as the FPS panel in `@examples/fps`.

## Commit Messages

Follow the Gitmoji specification.

## Benchmarks

Run the relevant benchmarks by tag or name (for example, `pnpm bench "@entity"`) and compare results before and after a performance change. See `pnpm bench --help` for options.

Keep benchmarks in `benches/` focused on common app workloads. Size them from `COUNT` in `benches/size.ts` and keep one-off experiments local.

## Testing Principles

- Cover the common paths that represent the 80% of real usage. Add edge-case tests only when the edge case is important or guards against a meaningful regression.
- Test observable features and user stories, not implementation details. Test internals only when an exceptionally difficult case cannot be covered reliably through public behavior.

## Comments

Comments are documentation. Keep them concise and explain the algorithm or feature, not the change or its history. Use simple punctuation with no semicolons or em dashes.

# Const Policy

We want reduce top level const and inline anything that is an explicit hook we need tweak often. Always ask yourself if a const needs to exist before making it. Prefer to inline.
