# @koota/devtools

A floating panel for inspecting koota worlds: their entities, traits, relations and storage. It is published as part of `koota`.

```tsx
import { Devtools } from 'koota/devtools/react'

;<Devtools world={world} />
```

```ts
import { createDevtools } from 'koota/devtools'

const devtools = createDevtools(world)
devtools.unmount()
```

`koota/devtools/react` renders with the app's own React. `koota/devtools` bundles Preact, so it works in an app without React. Use one or the other, since each entry has its own highlight tags.

Koota keeps no list of its worlds, so `world` takes one world or an array to pick from. The React component follows the prop, and `devtools.update(worlds)` does the same outside of React.

Traits, relations and worlds are named after their declarations by the `koota()` plugin from `koota/vite`, which also links each trait to its source. Without the plugin they are listed by id.

An entity is named by its identifier, so one with `Name('kris')` shows as kris. A number is an id and not a name. With several identifiers the one defined first names it, and with none it shows as `Entity 5`.

## Layout

The UI is split into layers that only depend downward.

| Layer                   | Knows about  | Purpose                                                                                                        |
| ----------------------- | ------------ | -------------------------------------------------------------------------------------------------------------- |
| `devtools/ui`           | React        | Primitives. Panel, sheet, scroll area, toolbar, page, row, button, input.                                      |
| `devtools/model`        | koota        | Plain functions that read a world and describe its traits and entities. No React.                              |
| `devtools/state`        | koota, React | Hooks that follow the world, the navigation machine, and highlight tags.                                       |
| `devtools/views`        | all of above | The screens: a list and a detail for worlds, entities, archetypes, traits and queries, and the relation graph. |
| `devtools/devtools.tsx` | views, state | Composition root. Owns navigation and hands each screen the events it can send.                                |

## Look

The panel is small, dark and quiet. Every screen is composed from the primitives in `ui`, and a view only has styles of its own for what no other view shows.

- Every line is a `Row`. Rows share one height and one left edge, so lists, properties and values line up on every screen.
- Color carries meaning. The accent is an entity, a badge is the type of a trait, and everything secondary is grey.
- Space and a few hairlines separate things. There are no boxes and no bullets.
- There is one `Button` for tabs, toggles, filters and actions. It has no background until it is hovered or active.
- Filters narrow a list. When none is active everything shows.

`ui/theme.module.css` is the only place colors, sizes and radii are defined.

## Discovery

The pages follow how koota stores a world, and every row opens what it stands for.

- An entity is in one archetype. An archetype is a set of table traits with the entities that hold them. A query is a set of terms that finds its entities in some of the archetypes.
- The world page is the world as storage. A bar shows how the rows in use are split between archetypes and how many are free. Below it is the memory layout. An archetype that has held an entity has a table with a row for each entity and a column for each field. A sparse trait has columns of its own in which the row is the entity id.
- The entity list finds entities by name or id. It also spawns an empty entity and opens its page, where it takes traits and can be destroyed.
- An archetype has no name, so it goes by its leading tag and the number of its other traits, as in `IsEnemy +5`.
- A sparse trait is not part of the archetype and is marked as sparse. A trait page says "moved to sparse" when the world took it out of the tables on its own.
- A query is listed once the app has run it, by the terms it was written with.

Hovering a tab names it. A tab shortens a large count, as in 9.2k. A more button joins the end of the row when the tabs do not all fit. Picking the tab that is already on screen shrinks the panel to that tab, and picking it again brings the panel back.

## Navigation

`state/nav.ts` is a finite state machine. The events and where each leads are listed in a table next to `transition()`, and `tests/nav.test.ts` tries every event from every screen. Screens never decide where to go. A row sends an event with `useSend` and the machine answers.

## Hotkeys

| Keys                             | Action                                            |
| -------------------------------- | ------------------------------------------------- |
| `Alt+I`                          | Inspect. The next entity picked in the app opens. |
| `Escape`                         | Stop inspecting.                                  |
| `Alt+M`                          | Minimize the panel or bring it back.              |
| `Cmd` or `Ctrl` with `+` `-` `0` | Scale the panel.                                  |

The search field of the entity list names the key for inspecting and says when it is on. Hovering the current tab names the key to minimize. The panel listens on the window, so the keys work while the app has focus. Alt is Option on a Mac.

## Highlighting

`state/highlight.ts` mirrors what the panel is doing onto the world as tags an app can query: `IsDevtoolsHovered` and `IsDevtoolsSelected` on entities, and `IsDevtoolsInspecting`, `IsDevtoolsHovering`, `IsDevtoolsSelecting` and `IsDevtoolsHighlighting` on the world. Import them from the same entry as the panel. One controller owns the hovered entity so rows can come and go without leaving a stale tag behind.

It works the other way as well, so an entity can be picked in the app like an element in the browser's devtools. The panel owns the hotkey and tags the world while it inspects. Only the app knows what is under the mouse, so it adds the tags to the entity.

```ts
if (world.has(IsDevtoolsInspecting)) {
  entity.add(IsDevtoolsHovered) // On pointer move. Lights up its row and brings it into view
  entity.remove(IsDevtoolsHovered) // On pointer out
  entity.add(IsDevtoolsSelected) // On pointer down. Opens its page and ends inspecting
}
```

The two entity tags work without inspecting too, for an app that selects entities in its own way.

Only one entity is hovered and one selected at a time. While the panel is mounted, a hook takes the tag from the entity that had it as soon as it is added to another. Removing `IsDevtoolsSelected` goes back to the entity list.

## Staying out of the app's way

The panel sits next to a real-time loop, so it follows four rules.

- Never subscribe to the app's traits. A trait with a hook takes the slower path that publishes every change. The only hooks are on the panel's own two entity tags, and only for adding them, since a hook on removal would slow down a reset of the world. `model/revision.ts` reads the counters koota already keeps, and `state/clock.ts` checks them ten times a second on one timer for the whole panel. A view only reads the world again when its counter moved.
- Never read membership through `world.query`. A query the devtools create is registered in the world for good. `model/membership.ts` reads the archetypes and the bits of sparse traits instead.
- Never run a query of the app. A run takes the changes a `Changed` or `Added` query holds. `model/queries.ts` works out what a query finds from its archetypes.
- Never move the app's rows. The highlight tags use sparse storage, so pointing at an entity leaves it in its archetype.
