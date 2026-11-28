# Glossary

At its core, Koota is a **world** that owns **entities** and gives them data through **traits**. A trait is defined once and shared, and each world that uses it owns the **storage** for that trait's records. **Relations**, **identifiers** and **machines** are traits with something more. A relation links one entity to another, an identifier gives an entity a key, and a machine holds an entity in one state at a time. A **query** is also defined once, and each world owns the set of entities that match it. A **view** is a sequence of entities that can be walked with their records. A query supplies one, an ordered relation keeps one, and sorting a query derives another. Query owns matching, storage owns rows and view owns walking. Anything that changes what an entity holds is a **command**. The domain that owns the data defines the command, and the world owns the buffer that decides when it applies. **Actions** are operations a user names and binds to a world.

**[World](src/world/)**. The runtime context that owns a set of entities and their data. Worlds can share trait definitions. Each query runs against one world. By default, worlds share a page table that maps entity pages to their owners. An isolated world has its own page table and entity ID space.

**[Entity](src/entity/)**. A handle used to look up all the records and relations belonging to one entity in a world. The handle stays the same as that data changes. A destroyed entity keeps nothing, and its id is reused under a new handle. Entity ids are leased to worlds in **pages** of 1024, and per-entity state is stored by page. Entity hooks report an entity being created and destroyed.

**[Trait](src/trait/)**. A named kind of data an entity can have. The `Position` **definition** describes its `x` and `y` fields. A **record** holds one entity’s coordinates, such as `{ x: 3, y: 4 }`. For a tag such as `Selected`, presence alone is the data. Trait hooks report an entity gaining, losing or writing a trait.

**[Storage](src/storage/)**. Where a trait’s data lives and how it is laid out. The layout stores positions by field, with separate columns for `x` and `y`, or as one coordinate object per entity. A trait’s **storage** property, fixed when the trait is defined, decides the **row** that holds an entity’s record. With `sparse` storage the row is the entity’s id. With `table` storage a **table** packs the entities that hold the same set of table traits into adjacent rows, so adding or removing one of those traits moves the entity’s row to another table. Storage owns rows. It knows nothing about queries, and only it knows where a record is.

**[Relation](src/relation/)**. A directed link from one entity to another. The link can carry its own record, such as the quantity of an item in a particular inventory.

**[Identifier](src/identifier/)**. A namespace of keys for looking up entities in a world. Within a scope, an exclusive identifier gives each key at most one owner. A shared identifier allows several entities to use the same key.

**[Machine](src/machine/)**. A finite state machine, an explicit set of states and the transitions allowed between them. Each state is a trait, and an entity using the machine has exactly one at a time. A **transition** moves it to another state, and a query can match a state like any other trait. A machine hook reports each transition.

**[Query](src/query/)**. A definition of which entities to select, such as those with both `Position` and `Velocity`. Worlds can share the same query, and each world has its own matching entities. Query owns matching. It decides which entities and which tables satisfy its terms, and it promises no order. The query hooks `onEnter` and `onExit` report an entity starting or ceasing to match.

**[View](src/view/)**. A sequence of entities that can be walked with their records. A query supplies its matching entities and an ordered relation keeps a list. Sorting a query derives a new order, while sorting an ordered relation reorders its list in place. A view chooses which traits a walk hands back, so it can expose just positions even when velocity is also required to match. View owns walking. It visits what the query matched in the rows storage reports, and it reaches a record only through the trait’s storage.

**[Hook](src/hook/)**. A callback attached to a point in a lifecycle, such as an entity gaining a trait. Each domain names its own points, and this one keeps their subscribers and calls them. A hook can cover every entity or just one.

**[Command](src/command/)**. An operation captured as data, so the world can decide when it runs. Each domain defines its own commands. A command applies at once, or waits in the **buffer** while a command, a walk or a hook is running. When the buffer empties the world has **settled**. A command runs in **phases**, each covering all it changes. An add **writes**, **reconciles** queries then **notifies** hooks. A remove or destroy notifies first, so a hook sees the entity whole. A command that changes several things runs them as one **batch**, which holds the later phases until every domain has written its part.

**[Actions](src/actions.ts)**. A group of named operations that read or write a world’s data. An action such as `equip` can link a character to an item and update the character’s traits.
