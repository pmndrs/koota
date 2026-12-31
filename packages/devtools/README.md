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

The panel is plain HTML, so it works in any app and never meets its framework. `koota/devtools/react` is a component that puts it next to a React app.

Koota keeps no list of its worlds, so `world` takes one world or an array to pick from. The React component follows the prop, and `devtools.update(worlds)` does the same outside of React.

Traits, relations, systems and worlds are named after their declarations by the `koota()` plugin from `koota/vite`, which also links each trait and system to its source. Without the plugin they are listed by id.

Source opens in the editor you have open, which the `koota()` plugin detects. The settings behind the more button show which one that is, and another can be picked there. With several open, it is the first in the list there. The `editor` prop sets one for everybody who has not picked. Without any of these the panel asks. All of them open by a link, so none needs its command installed. The plugin opens the link, since the browser inside of VS Code ignores it, and the page does when the plugin cannot.

An entity is named by its identifier, so one with `Name('kris')` shows as kris. A number is an id and not a name. With several identifiers the one defined first names it, and with none it shows as `Entity 5`.

## Layout

The devtools are a Koota app that keeps its state in an isolated world of its own, so they take no entity ids from the app they look into. The source is split by domain. A domain only depends on the ones above it in this table, and none of them imports from the frontend.

| Domain             | What it owns                                                                                                                |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `tags`             | The tags that the devtools and an app share.                                                                                |
| `panel`            | The one entity of the panel, whether it is open, its scale, and how much room it has.                                       |
| `source`           | Where something was declared, and the editor that it opens in.                                                              |
| `traits`           | What a trait of the app is: its name, type, storage and churn.                                                              |
| `changes`          | Whether something in a world of the app has changed.                                                                        |
| `worlds`           | The worlds of the app, and the one the panel inspects.                                                                      |
| `archetypes`       | The archetypes of a world, the kinds they form, and how those that are alike differ.                                        |
| `entities`         | What an entity of the app holds, who holds a trait, and every edit to them.                                                 |
| `queries`          | What the queries of the app find.                                                                                           |
| `systems`          | What the systems of the app do: their order, how long they take, and what they read and write.                              |
| `relations`        | The graph and the trees that relations form, and how many targets a source has.                                             |
| `storage`          | How a world lays out its entities, and the memory that takes.                                                               |
| `hooks`            | The hooks of the app, on the world, its traits and its queries, and who they follow.                                        |
| `graph`            | A graph of any kind on the panel: its nodes and links, where they go and what is in view.                                   |
| `navigation`       | The screen the panel is on, everywhere it can go, and the way back.                                                         |
| `highlight`        | The entity that is hovered and the one that is selected, in the panel and in the app.                                       |
| `frontends/html`   | Draws the devtools and passes on what the user does. It has a folder for each kind of page, and the primitives are in `ui`. |
| `frontends/react`  | The component that mounts the panel for a React app.                                                                        |
| `frontends/webgpu` | Draws the graph on a canvas of the page and lets the mouse move it. It only knows circles and cards of text.                |

`world.ts` puts the domains together, `schedule.ts` orders their systems, and `headless.ts` runs them without a frontend. A frontend starts the devtools with `startDevtools` and runs their schedule itself. On a server `createDevtools` runs them headless, since there is no page for a panel.

## Look

The panel is small, dark and quiet. It opens at its smallest and has two lines in its bottom right corner to drag it larger by, which show while the mouse is on it. A double click there makes it small again. It is at most 640 wide, since rows are read across, and as tall as the window. Every screen is composed from the primitives in `frontends/html/ui`, and a view only has styles of its own for what no other view shows.

- Every line is a `Row`. Rows share one height and one right edge for figures, so lists and properties line up on every screen.
- The header is one bar of two lines, the tabs and the `PageHeader` of the page below them. A list has its search in that line, since the tab names it already, and a page has its `PageTitle`. `PageActions`, which are icons, are at the right edge. The title has the color of a row and is hardly larger, since the facts below it are what there is to read. The header stays in place and has the color of the page. It turns lighter once something is under it, so it needs no line or shadow.
- At 410 pixels or wider, a `Split` shows a page beside its list, where the selected row stays lit. The world has its traits beside its storage. A graph fills the panel until you pick a node. The × in the details header closes all pages beside the graph and restores its full width. You can drag the divider to adjust the width of either pane. Each has a line of the header and scrolls by itself.
- From 380 to 409 pixels, only the names in a list stay beside an open page. A graph gives way to its list or tree. Below 380 pixels, the page fills the panel. The back arrow returns to the full list or graph.
- A `Picker` is what opens to pick something, such as a trait to add. It is a `Sheet` in a small panel and a `Popover` from 380 on. A popover is at what has opened it, which stays lit, and can reach out of the panel. It is a shade lighter than the panel and has a clear edge, so its rows are not taken for those around it. A click or a scroll outside closes it, and so does Escape. The menu of the tabs is one as well. A sheet lies over the page. It is as tall as what is in it and has the corners of the panel. It can be dragged from anywhere but a text or a list that has scrolled, and a fling or a drag past its middle closes it, as do Escape and a click outside.
- Every search is a `TextInput`. Once there is a text in it, a cross at its end empties it, and so does Escape.
- A `PageBody` is the rest of a page, which scrolls. `PageFacts` at its top is a row of `Fact`s, each a rounded block with a quiet label above a value. A picture among them has the label and no block. Sections follow. A name in a row that does something else can be a `Link` to its page. Each piece is optional, and a page adds only what it needs.
- A `Section` is a part of a page, with a line between it and a section above, as wide as its content. Sections never sit inside each other. Whatever is inside one is one tree of rows. An `Info` at the right edge of its heading explains it while the mouse is on it, for a section that its rows do not explain.
- A `Fold` is a row that opens. The arrow of anything that opens is in the first column, where other rows have their icon. It is darker than the arrow of a section, so that a flat list still shows what is inside of what. The rows inside it keep to its columns, with a little space after the last, and only what is inside of those is set in. Under the mouse, a row that leads to a page or can be edited lights up from edge to edge, and one that opens in place only has its arrow and grey text lighten. An arrow means that rows appear below it. A row that shows more of a list has an `UnfoldIcon` and says so, as in `show more`, with how many in a `Chip`. A relation of an entity has the number of its targets in one as well.
- The values of fields are one column, however deep a field is, so they can be read down. What can be edited has the color of its type, and everything else is grey. The schema of a trait is laid out like its values, in the color of text since they are only there to read. A trait that gives each entity a table of its own has the schema of a row. A click anywhere on the row turns its values into inputs, with the text where it was. Enter hands over what was typed and Escape does not. A boolean flips instead. A number is rounded to what fits, and the input holds all of it. A field that is always the same few numbers, such as a position, has them on its line, each in a place of its own so that they hold still while they change. A list that can grow is a `Fold`, so rows do not come and go while the app runs. An identifier of an entity opens to its key, which is a field like any other. A key that another entity has is not taken from it. A table that an entity owns has values that can be edited too, but only the app changes how many rows it has, with `resize`.
- A `Branch` joins the rows of a tree where each row comes from the one it hangs under, such as archetypes. A path goes straight down and steps to the side only where it parts. The dot of a row is filled when there is something in it, and outlined in the same color when things only stop there on the way to a row below.
- A graph is a `GraphView`, which fills a `PageView`, the rest of a page that does not scroll. A page says which nodes and links there are, and `frontends/webgpu` draws them. They are entities, and what lays them out, moves and draws them are systems. A node lights up as soon as the mouse is on it, and a card that has more to show opens once the mouse has rested there, so one that is only taken to be moved stays shut. A drag moves a node, or the graph when it starts beside the nodes. Two fingers move the graph too, and a pinch or the wheel of a mouse zooms it. Safari does not tell a mouse from a trackpad, so its wheel needs the control or command key to zoom. The dots behind it move and zoom with it. As they spread, they grow into those of a higher order and new ones come up between them. It is fit into view until the user moves it, and a button fits it again. It is laid out again only when its nodes or links change, and its nodes slide to their new places. A node that the user has moved stays there, also when the panel comes back to the graph, until the button that resets the layout. The others are laid out as if it had not been moved, so nothing jumps when it is dropped. The layout only knows folded cards. One that unfolds hangs from its corner and lets the others be, except for those below that it would cover. These make way until it folds again. Nothing is drawn while it holds still. A page without WebGPU says so where the graph would be, and has the list or the tree. It is only there for a page on `https` or `localhost`.
- A `Strip` is a row of parts in order, for time. Their widths or heights are what they compare, the longest are the brightest, and each says what it is as soon as the mouse is on it.
- A `RowMeter` is a count at the right edge with a small bar before it, for a list that is compared by both. A `RowStack` is the text of a row with a bar below it, which starts where the text does. Only the traits of an archetype go on over a second line, in a list and on the page of an entity. An arrow after the last of them unfolds those that do not fit.
- Color carries meaning. The accent is an entity, a badge is the type of a trait, gold is time, and everything secondary is grey, as every count is. What one thing has and another has not is in muted green and red with a plus and a minus, as in a diff. A count has three digits at most, as in `9.2k`.
- Everything is flat. Space and a few hairlines separate things, with no bullets. A hairline is as wide as the content, between the sections of a page and below a `Toolbar`. The facts of a page are the only thing in blocks.
- There is one `Button` for tabs, toggles and actions. It has no background until it is hovered or active. Whatever does something is a single icon, and the same icon wherever it does the same, such as the trash for an entity and for a trait of one. These icons are lines of one weight, and the glyph is in line with the edge of what is around it. An icon has a `tooltip`, which names it once the mouse rests on it. From then on the others show theirs at once, until the mouse has been off them for a moment. Text that is cut off shows all of itself in the same way, wherever it is, since every part of a row or page that can run out of room is a `CutText`. A label that is there to be read off, as in the storage diagram, does not wait and is on no timer.
- An `Option` is a row of a picker with a check while it is picked. A setting is a row that looks like what it does. One of a few options opens such a picker, a number is an input in the row, and what is on or off has a `Switch`.
- Filters narrow a list. When none is active everything shows. A `Filter` is an icon in the header, which stays in reach however far the page has scrolled. It opens a `Picker` with an `Option` for each value there is, in the marks the page uses. A picked one has a check, and what the page leaves out is grey. A trait is unused when the world knows it but no entity has it now.

`frontends/html/ui/theme.module.css` is the only place colors, sizes and radii are defined.

## Keeping the page up to date

The page is made of plain elements, without a framework. A view is a function that builds its elements once. Whatever can change in them is a function as well, such as a text, a class or a width. Each refresh calls these again and writes to the page only where one of them gives another value.

- `when` shows a part of the page for as long as there is something to show in it, and `each` has a part for every item of a list. They build what comes and remove what goes, and leave the rest as it is.
- `createState` is for what only the view knows, such as whether a menu is open.
- `derive` works something out again only when what it comes from has changed.
- A click, a key and a tick of the clock can come with changes anywhere in the app, so everything is read again. Moving the mouse and scrolling only change the view, which then goes by what was read before.

What is on the page is up to `ui/view.ts`, when it is brought up to date to `ui/refresh.ts`, and `ui/element.ts` makes the elements. What the views read from the app is in `app-data.ts`, which reads each thing once for all that show it.

## Discovery

The pages follow how koota stores a world, and every row opens what it stands for.

- An entity is in one archetype. An archetype is a set of table traits with the entities that hold them. A query is a set of terms that finds its entities in some of the archetypes.
- The panel starts on the world page, which shows how the world stores its entities. An archetype that has held an entity has a table with a row for each entity. Each table has room of its own and doubles it when it is full, so each is a box of its own, as wide as its room and filled by the rows in use. The purple line below a box runs over the same rows and is marked where the entity also has a sparse trait. The boxes are right below the facts, and pointing at one lists the traits of its table. Spare rows are not added up, since no table can use the room of another.
- Archetypes are grouped by the kind of entity they hold. Two are of a kind when they share more traits than they differ in. The boxes of a kind sit together, so a kind that is split over many tables looks cut up. Boxes of tables that nothing is in come last.
- The tables and the sparse traits have a section each. The bar of a table is small and stands beside its count, as long as its room next to the largest table of the list. It is left out when a list is too narrow for it. The rows of a table are packed, so its bar fills from the left and the rest is spare.
- Archetypes are listed in the same way everywhere, each with a count. On the page of a trait or a query it is how many of the entities on that page are in there. Only the list of tables and that of the archetypes tab are about storage, so only these have the bars.
- The archetypes of a kind hang below each other in a list, with a gap before the next kind. The first lists its traits, and each one below names those it adds. A tag that all of the kind hold comes first, or else a trait that few other kinds have. All of them have the same color, since none matters more to koota than another. The world keeps its traits on an entity of its own, which is in an archetype like any other. It comes last and goes by `IsExcluded`, the tag that keeps it out of queries. A table that nothing is in stays for reuse, and keeps its place in the list. Often an entity is spawned into one and moves on in the same frame, when something adds a trait to it. No reading of the panel finds an entity there, but the version of the archetype tells that rows came and went, so it says `passthru` in place of a count that would always be 0. That is only said of an archetype with others below it. At the end of a path there is nothing to move on to, so one that entities are spawned into and destroyed in at once has the count of 0 that it always has. Koota also has archetypes that never held an entity, since it reaches a new one a trait at a time and keeps the steps on the way. They have no table, so the devtools neither list nor count them.
- The archetypes tab draws the tables in use as cards, like the schema of a database, and has the list one icon away. The head of a card is the number of entities, filled as far as the room of the table is used, and below it is a row for each trait. A line leads to a table that has the same traits except for the ones its card names, and ends on that row. The mouse on a card opens it to all of its traits. The lines come from the steps that koota has taken from one table to another, a trait at a time, so the same tables can be joined in more than one way. A table without such a step hangs under the one that has the most of its traits. When a trait took the place of another, the table in between is empty and left out, and the tables around it are joined to the largest of them. A line does not say that entities went that way, since koota also takes these steps to spawn an entity and does not count them.
- A sparse trait keeps its values by entity id and is part of no archetype, but each entity that has it is in one. The bar of a sparse trait is as small as that of a table and in line with it, but there is no room to fill, so it is all of the entities and filled by those that have the trait. Its page lists the archetypes of those entities. The page of an archetype leaves sparse traits out, since an entity can gain or lose one without leaving it. Purple always stands for sparse traits. Relations and identifiers are sparse as well. When a relation links entities to several others, the links have a line of their own.
- Churning lists the traits in tables that koota would make sparse if they churned more, the closest first. A trait opens to the signs koota goes by, and its page has them too. The first sign to reach its limit moves the trait, so its level is the higher one and not a sum. Removals count each time an entity loses the trait and lives on. They halve every 64 rounds of the app's schedule, so a level can hold still or fall, and an app without systems has no rounds and keeps them. Small tables are those a tag splits entities into, which koota checks when the tables or the entities of the world double. The numbers come from the functions koota decides with, in `core/src/trait/churn.ts`. A trait that was moved is marked as "moved here" in the list of sparse traits.
- Hooks lists what has hooks: a trait by `onAdd`, `onRemove`, `onChange` and `onTransition`, a query by `onEnter` and `onExit`, and the world itself. A hook is one callback, and is always named by the method that adds it. The page of the trait or the query has a row for each with who it follows, which is every entity or the ones it names. On a query that names a target of a relation, that is the target. The React and Svelte hooks add their own, so `useTrait` is an `onRemove` and an `onChange` on one entity. Left out are the two hooks of the panel, and what the React and Svelte hooks use to hear that an entity is gone.
- A size is what the values take, with the spare rows. Typed fields such as `f32` have an exact size. Any other value counts as 8 bytes and the size starts with `~`, since the JavaScript engine decides what it takes, which was about half to one and a half times as much in the browsers we measured. A table that an entity owns counts with its rows. The objects a value refers to, relations with many targets, identifiers and koota's own records are left out.
- The entity list finds entities by name or id. It also spawns an empty entity and opens its page, where it takes traits and can be destroyed.
- An archetype has no name of its own, and one of its traits would pass for the trait. Its page goes by its id, as in `Archetype 9`. Everywhere else an archetype goes by all of its traits. A tag that all of its kind hold comes first, or else what sets it apart from the others of its kind.
- The page of an archetype draws its table as the storage diagram does, without the purple line. Pointing at the rows in use or the spare ones says how many there are and what they take in memory.
- A sparse trait is not part of the archetype, so the archetype of an entity does not list it among the others. The page of a trait names its storage, and says "moved to sparse" when the world took it out of the tables on its own.
- The relations graph has a circle for each entity that relates to another. Those that cannot be told apart share one, which is larger the more there are. It has their count in it and their traits below, on two lines at most. A single entity is blue and has its name below, so a number is always a count. The text goes away when the graph is too small to read it, and the mouse on a circle always tells all of it. A group opens as a list of its entities, under a row for their archetype that leads to its page. Entities differ by their traits, by what they relate to and by what that relates to in turn. A graph that would have more than 60 circles that way is drawn with fewer of these differences, down to one circle for each archetype.
- A query is listed once the app has run it, by the terms it was written with. One that asks only for traits of the world, such as `Global(Time)`, finds no entities and is left out. The page of a system that runs it has those traits among what it reads and writes. Those that only differ by the target of a relation are one query to koota, which goes by any target, as in `Targeting(*)`. Koota runs queries of its own to find what one on changes could report, and those are listed as well. For `Changed(Health)` that is `Health`, which the app shares when it asks for the same. For `Removed(Health)` it is a query on the tag that koota gives an entity from when it loses the trait until it gains it back. That tag has no name in the code of the app, so it is listed by what it is, as in `Removed Health tag`.
- A system is listed once it has run while the panel was on the page, below the system that calls it and in the order they run. A place it is rarely called from is left out, such as an event that also runs the schedule. The strip above the list has a part for each system, as wide as the time it takes without the systems it calls. A flame marks one that is hot, which takes at least three times an even part of that time, and at least a tenth of it. A time is the average of the last hundred calls. Browsers round their clock, some to a tenth of a millisecond, so a single short call can say little.
- The page of a system lists the traits that it reads and writes, and those that it adds and removes. Its queries tell what they hand over once it has walked them. The rest, such as `entity.set`, is read from its code and from that of the functions and actions it calls, so it shows before it happens. The `koota()` plugin does that in the dev server. A trait that a function is handed under another name is not found, and without the plugin only the queries tell. A trait it reads is marked "last frame" when only systems that run later write it, so it reads what they left in the frame before, or in the pass before when they run several times a frame. It also says how many entities the system spawns and destroys. A trait that is removed often adds to its churn.

Hovering a tab names it. A tab shortens a large count, as in 9.2k. Archetypes, queries and relations are used less, so they are the first to go behind the more button at the end of the row when it runs out of room, and so are the settings of the devtools and the systems of an app that has run none. One of them joins the row while it is on screen, and a wider panel has room for more of them. Picking the tab that is already on screen shrinks the panel to that tab, and picking it again brings the panel back.

## Hot updates

The panel follows edits that the `koota()` plugin applies while the app runs, and stays on the page it is on.

- The page of an edited system starts over with what the new code does. A system that is no longer called leaves the list, and one that moved is listed where it runs now.
- Koota keeps the queries of the old code until the world is reset. The panel leaves out those that no system walks any more. It can only tell once the system has run again, so while the app is paused everything stays.
- New and removed fields of a trait show on every entity, and in the sizes.
- When the edit mounts the component of the devtools again, the panel is handed over and not made anew. In a module that accepts its own edits, pass `devtools.unmount` of `createDevtools` to `import.meta.hot.dispose`, or a second panel appears.

An edit that koota cannot apply reloads the page. The panel comes back where it was, on the same tab and minimized if it was. The browser keeps this for its own tab, so a new visit starts with the defaults of the app. The panel size, divider positions and settings carry over to new visits.

## Navigation

`Screen` in `navigation/traits.ts` is a machine on the entity of the panel. Its states are the screens, and one that is about something carries it, as in `ShowsEntity({ entity })`. The table of the machine says which screens each one can lead to, and anything else throws. `navigationActions` has everywhere the panel can go, so a thing opens on the same screen whatever led to it. The entity that a world keeps its traits on opens the page of that world.

Opening something leaves the screen it was opened from on the `Trail`, as an entity in the same state of `Screen` with a relation to the panel. `goBack` returns to the last of them, one at a time, and to the list of a page that nothing has led to. Picking a tab, inspecting and turning to another world start over with an empty trail. Rows of a list use `listActions`, which go to the same places. What they open takes the place of the pages that the list has open beside it, so one pick after another leaves nothing to go back through. The arrow before the title goes back too, and its tooltip says where to. A page that a tab leads to has none, such as the page of a single world, and neither has one that is beside the list or graph it was opened from. The title stays in the header, so the arrow is in reach however far down a page is.

The tab on screen is the one that the trail starts from, so a trait opened from a query is still in the queries tab. Only the page of a world is always in the tab of the world. Within a tab, a `PageStack` slides a page in from the right when it leads deeper and out again on the way back. Another tab shows at once, and so does every page for someone who prefers reduced motion.

A screen that is gone back to is as it was left. `ScreenMemory` goes on the trail with it, and a view keeps its state there with `createKeptState`, such as a search or whether a section is open. A `ScrollArea` or `Fold` does so when it has a `keptAs`.

A screen never outlives what it is about. When its entity, trait, archetype or query is gone, the panel goes back, past any other screen that has nothing left to show. Minimizing the panel ends inspecting.

## Hotkeys

| Keys     | Action                                            |
| -------- | ------------------------------------------------- |
| `Alt+I`  | Inspect. The next entity picked in the app opens. |
| `Escape` | Stop inspecting.                                  |
| `Alt+M`  | Minimize the panel or bring it back.              |

The search field of the entity list names the key for inspecting and says when it is on. Hovering the current tab names the key to minimize. The panel listens on the window, so the keys work while the app has focus. Alt is Option on a Mac.

## Settings

The gear behind the more button leads to the settings, which are in the middle of a wide panel. The browser keeps them for every visit to the page.

| Setting        | What it does                                                                                                   |
| -------------- | -------------------------------------------------------------------------------------------------------------- |
| Open source in | The editor for the source of a trait or a system.                                                              |
| Scale          | How large the panel shows, from 50% to 300%. The page keeps its own zoom.                                      |
| Record systems | Times the systems, and counts what they spawn and destroy. Turned off, it leaves that out, to profile the app. |

## Highlighting

The `highlight` domain mirrors what the panel is doing onto the world as tags an app can query: `IsDevtoolsHovered` and `IsDevtoolsSelected` on entities, and `IsDevtoolsInspecting`, `IsDevtoolsHovering`, `IsDevtoolsSelecting` and `IsDevtoolsHighlighting` on the world. Import them from the same entry as the panel. What the panel points at is a machine of its own, so rows can come and go without leaving a stale tag behind.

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

The panel sits next to a real-time loop, so it follows five rules.

- Never subscribe to the app's traits. A trait with a hook takes the slower path that publishes every change. The only hooks are on the panel's own two entity tags, and only for adding them, since a hook on removal would slow down a reset of the world. `changes/revision.ts` reads the counters koota already keeps, and `frontends/html/clock.ts` checks them ten times a second on one timer for the whole panel. A view only reads the world again when its counter moved, and the page is only written to where it shows another value.
- Never slow the app down to keep up with it. After each tick the clock rests for thirty times as long as the tick took, so the panel takes about 3% of the main thread at most. In a huge world it falls behind instead.
- Never read membership through `world.query`. It skips the world entity, and a query the devtools create is registered in the world for good. `entities/membership.ts` reads the archetypes and the bits of sparse traits instead.
- Never run a query of the app. A run takes the changes a `Changed` or `Added` query holds. `queries/queries.ts` works out what a query finds from its archetypes.
- Never offer to edit a trait that is not the app's. `isAppTrait` keeps the panel's own tags and the tags koota keeps for `Removed` queries out of every list of traits. Adding one of those by hand would report a loss that never happened, and removing one would hide a loss from the app.
- Never move the app's rows. The highlight tags use sparse storage, so pointing at an entity leaves it in its archetype.

Koota tells the devtools when a system starts and ends, through a slot of the world that is empty without them, and measures nothing itself. `systems/recording.ts` reads the clock and the number of entities between two of these, and puts the difference down to the system that ran. That takes about a quarter of a microsecond for each call of a system, however many traits there are. What a system does to traits is never watched. `systems/effects.ts` reads it from what the `koota()` plugin leaves on each function, once a page asks for it. With "Record systems" off in the settings it only notes which systems run and in what order, which takes about 25 nanoseconds for each call.
