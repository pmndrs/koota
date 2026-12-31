---
title: Devtools
description: Inspecting and editing a running world
nav: 11
---

The devtools are a floating panel that shows what is in a running world. Use it to browse entities, edit their values and see where your systems spend their time.

## Add the panel

With React, mount `Devtools` anywhere in your app.

```jsx
import { Devtools } from 'koota/devtools/react'

function App() {
  return (
    <WorldProvider world={world}>
      <Game />
      {/* Vite leaves this out of the production build */}
      {import.meta.env.DEV && <Devtools world={world} />}
    </WorldProvider>
  )
}
```

The panel is plain HTML, so it works with any other framework or none.

```js
import { createDevtools } from 'koota/devtools'

if (import.meta.env.DEV) createDevtools(world)
```

Pass an array to switch between several worlds.

```jsx
<Devtools world={[gameWorld, uiWorld]} />
```

> [!NOTE]
>
> - `createDevtools` returns an object with `update(worlds)` to change the worlds and `unmount()` to remove the panel. The component follows its `world` prop.
> - The panel reads the world directly, so the world has to live on the page and not in a worker.
> - On a server there is no page, so `createDevtools` runs without a panel.

## Show names and source

Add the [Vite plugin](../frameworks/vite.md) so traits, relations, systems and worlds show the name they were declared with. Traits and systems also link to their source, and each system lists the traits it reads and writes. Without the plugin, everything shows by number.

Entities show their [identifier](identifiers.md) when they have one.

```js
const Name = identifier()

world.spawn(Name('player'), Position) // Shows as player
world.spawn(Position) // Shows as Entity 2
```

## What you can see

| Tab            | What it shows                                                                                                              |
| -------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **World**      | How the world is stored, its estimated size, its hooks and its world traits.                                               |
| **Entities**   | Every entity. Spawn and destroy them, add and remove traits, and click a value to edit it.                                 |
| **Traits**     | Each trait with its schema, its hooks, and the entities and queries that use it.                                           |
| **Systems**    | How long each [system](../world/introduction.md#systems) takes, what it reads and writes, and what it spawns and destroys. |
| **Archetypes** | Which combinations of traits exist, how they differ and how full their tables are.                                         |
| **Queries**    | Each query with its terms and how many entities it matches.                                                                |
| **Relations**  | Which entities point at which, as a graph or a tree.                                                                       |

The queries include those Koota runs for itself behind `Added`, `Changed` and `Removed`. `Lost(Health)` finds the living entities that lost `Health` and have not gained it back.

Editing a value goes through `set`, so your [change events](events.md) and reactive components follow.

> [!NOTE]
> The graphs of archetypes and relations need WebGPU. Without it, switch to the list or the tree.

## Pick entities in your app

Press `Alt+I` (`⌥I` on a Mac) to inspect, then point at an entity in your app and click to open it. Your app knows which entity is under the pointer, so it tags that entity for the panel.

```js
import { IsDevtoolsHovered, IsDevtoolsInspecting, IsDevtoolsSelected } from 'koota/devtools'

element.addEventListener('pointerover', () => {
  // The world has this tag while the panel inspects
  if (world.has(IsDevtoolsInspecting)) entity.add(IsDevtoolsHovered)
})

element.addEventListener('pointerout', () => {
  if (entity.isAlive()) entity.remove(IsDevtoolsHovered)
})

element.addEventListener('pointerdown', () => {
  // Opens the entity in the panel and ends inspecting
  if (world.has(IsDevtoolsInspecting)) entity.add(IsDevtoolsSelected)
})
```

The panel sets the same tags when you hover or open an entity in it. Query them to mark the entity in your app.

```js
world.query(IsDevtoolsHovered, Position).each((position) => {
  drawOutline(position)
})
```

> [!NOTE]
> One entity is hovered and one is selected at a time. Adding a tag to another entity takes it from the one before.

## Settings

Press `Alt+M` (`⌥M` on a Mac) to minimize the panel, and drag its corner to resize it. A wide panel shows a page beside its list, and you can drag the line between them. In its settings you can pick your editor, change the scale or stop recording systems. Your browser remembers what you pick.

Options set the defaults for everyone on the project.

```jsx
<Devtools
  world={world}
  defaultOpen={false} // Start minimized
  defaultPosition={{ x: 16, y: 16 }}
  editor="zed" // Used until someone picks another
/>
```

`createDevtools(world, options)` takes the same options. `editor` is one of `vscode`, `cursor`, `zed`, `windsurf`, `antigravity`, `webstorm` or `idea`. Without it, source opens in the editor the Vite plugin detects.

> [!NOTE]
> Recording takes about a quarter of a microsecond for each system call. Turn off **Record systems** when you profile your app.
