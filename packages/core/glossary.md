# Glossary

In Koota, a **world** owns **entities** and their data. For example, each car in a race can be an entity. A car keeps its identity as its **traits** change. All cars share the same `Position` trait definition, and each has its own **record** of coordinates. By default, traits use table **storage**. Cars with the same set of table traits share an **archetype**, even when their positions differ. Some traits have special roles. An **identifier** lets you look up a car by number, a **relation** links it to its driver, and a **machine** defines the allowed transitions between `Ready`, `Racing`, and `Finished`. **Actions** are named operations you bind to a world. For example, a `startRace` action can issue a **command** for each ready car to enter `Racing`. A **hook** can start each car’s timer when it enters that state. A **query** for `Racing`, `Position`, and `Velocity` finds cars across archetypes. Each frame, a movement **system** walks the resulting **view** to update each car’s position using its velocity. When the app is built, a **compiler** can rewrite that system so the same walk takes fewer steps.

**[World](src/world/)**. The runtime context that owns a set of entities and their data. Worlds can share trait definitions. Each query runs against one world. By default, worlds share a page table that maps entity pages to their owners. An isolated world has its own page table and entity ID space.

**[Entity](src/entity/)**. An entity is both an identity in a world and a handle for accessing its data. Its identity stays the same as its traits and relations change.

**[Trait](src/trait/)**. A named kind of data an entity can have. The `Position` **definition** describes its `x` and `y` fields. A **record** holds one entity’s coordinates, such as `{ x: 3, y: 4 }`. A **cursor** is a borrowed position on one entity’s row that reads and writes its fields in place, where a record is a copy of them. For a tag such as `Selected`, presence alone is the data. Trait hooks report an entity gaining, losing or writing a trait. The trait domain chooses each trait’s storage. Other domains tell it how a trait is used, and only the trait domain moves a trait to another storage.

**[Archetype](src/archetype/)**. A group of entities in a world that share the same set of table traits. Their trait values and sparse traits can differ. Adding or removing a table trait moves an entity to another archetype.

**[Table](src/query/tables.ts)**. The rows of one archetype. A query hands out the columns of its tables as they are stored. They are good until entities enter, leave or move. Writes to a column are visible immediately and skip change detection.

**[Storage](src/storage/)**. How a world organizes a trait’s records. With `table` storage, the default, records are grouped by archetype. With `sparse` storage, an entity can gain or lose the trait without changing archetypes. Which one a trait uses is the trait domain’s choice.

**[Relation](src/relation/)**. A directed link from one entity to another. The link can carry its own record, such as the quantity of an item in a particular inventory.

**[Identifier](src/identifier/)**. A namespace of keys for looking up entities in a world. Within a scope, an exclusive identifier gives each key at most one owner. A shared identifier allows several entities to use the same key. A command waiting in the buffer **reserves** the free exclusive keys it assigns, so a lookup resolves them before the command runs.

**[Machine](src/machine/)**. A finite state machine, an explicit set of states and the transitions allowed between them. Each state is a trait, and an entity using the machine has exactly one at a time. A **transition** moves it to another state, and a query can match a state like any other trait. A machine hook reports each transition.

**[Query](src/query/)**. A set of conditions for selecting entities, such as having both `Position` and `Velocity`. Running a query in a world returns a view of the matching entities without guaranteeing their order. A domain that writes tells the query domain what changed, and only the query domain updates which entities match. A query can also report only what was added or written since it last ran. The query domain remembers what each such query has reported.

**[View](src/view/)**. A sequence of entities that can be walked. A query returns a view of its matches. An ordered relation maintains a view of related entities, such as a parent’s children. You can sort a view and choose which trait records to access as you walk it.

**[Hook](src/hook/)**. A callback attached to a point in a lifecycle, such as an entity gaining a trait. Each domain names its own points, and this one keeps their subscribers and calls them. A hook can cover every entity or just one.

**[Command](src/command/)**. An operation captured as data so the world can decide when to apply it. Commands normally run immediately. During a **defer scope**, such as a view’s `each` walk, a hook, or another command, new commands wait in a **buffer**. They run in order when the outermost scope ends. A command’s **phases** determine what hooks can observe. When adding traits, the world **writes** all the new traits, **reconciles** affected queries, then **notifies** add hooks. Before removing traits or destroying an entity, it notifies removal hooks while they can still read all the entity’s traits. A command that changes several things runs them as one **batch**, which holds the later phases until every domain has written its part. The world has **settled** when the buffer is empty. A settled world with no open defer scopes is **at rest** and can safely change a trait’s storage.

**[System](src/system/)**. A unit of work that reads or updates a world. The app decides when systems run and in what order. For example, it can run the movement system before checking for collisions at the cars’ new positions. The system domain gives each system created with `system()` a stable identity and tracks which one is running on each world. The view domain uses that identity to keep each system’s query views separate.

**[Actions](src/actions.ts)**. A group of named operations that read or write a world’s data. An action such as `equip` can link a character to an item and update the character’s traits.

**[Compiler](../vite/src/compiler/)**. A build step that rewrites an app’s systems and actions into code that does the same thing with less work. It reads what the code names, such as a trait and its fields, and replaces a call with one made for that place. It changes code only where it can show the result is the same and leaves the rest as written, so compiled and hand-written code run side by side. Compiled code reaches the other domains through a surface of its own that no other code uses.
