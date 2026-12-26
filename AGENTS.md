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

**IMPORTANT:** Always use kebab-case for file names, even if it is not the usual convention.

The `skills/koota` directory contains a skill with reference documentation for the koota project. When updating the README, the skill should be updated as well to keep documentation in sync. Follow best practices for agent skills.

## Koota app conventions

- Organize an app's source by domain. A domain is a directory that owns one concept. Introduce one when you can name the concept and state its responsibility in one sentence.
- A domain's contract is its code. Traits describe state, actions expose commands, and systems expose work a schedule can order.
- Compose complex domains from simpler ones. Dependencies point toward the simpler domain, and the schedule coordinates peers.
- Let structure follow substance. A concept earns its own file when it becomes substantial, and its own directory when it has supporting pieces.
- The app runs without a frontend. A frontend projects the world and hosts input under `src/frontends/<name>/`, and code outside `src/frontends/` never imports from it.

The shape, trimmed from [N-body](examples/n-body/src):

```
src/
  time/           # a simple domain that others depend on
    traits.ts
    systems.ts
  bodies/         # a domain composed on top of time
    traits.ts
    actions.ts
    systems.ts
  frontends/
    three/        # one projection of the world
  world.ts
  schedule.ts     # orders the systems of every domain
  headless.ts     # runs the app with no frontend
```

## Commit Messages

Follow the Gitmoji specification.

## Benchmarks

Run the relevant benchmarks by tag or name (for example, `pnpm bench "@entity"`) and compare results before and after a performance change. See `pnpm bench --help` for options.

Keep benchmarks in `benches/` focused on common app workloads. Size them from `COUNT` in `benches/size.ts` and keep one-off experiments local.

## Testing Principles

Tests are documentation. You can create tests for iteration but they should always be removed when you are done and replaced by minimal tests that document the feature.

- Cover the common paths that represent the 80% of real usage. Add edge-case tests only when the edge case is important or guards against a meaningful regression.
- Test observable features and user stories, not implementation details. Test internals only when an exceptionally difficult case cannot be covered reliably through public behavior.

## Comments

Comments are documentation. Keep them concise and explain the algorithm or feature, not the change or its history. Use simple punctuation with no semicolons or em dashes.

# Const Policy

We want reduce top level const and inline anything that is an explicit hook we need tweak often. Always ask yourself if a const needs to exist before making it. Prefer to inline.
