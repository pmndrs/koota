# Glossary

In a race, each car is an **entity**. Two **traits** describe where it is and where it has been. The car’s current position is part of its row in a **table** shared with other cars. The car owns a whole table of past positions, one row per sample.

**[World](../../docs/world/introduction.md)**. A collection of entities and their data. Each entity belongs to one world.

**[Entity](../../docs/entity/introduction.md)**. A stable identity in a world. Depending on the trait, the same entity can identify one row in a shared table or an entire table of its own.

**[Trait](../../docs/trait/introduction.md)**. A named kind of data an entity can have. A trait’s **definition** describes the data, and a **record** holds one entity’s values. A **tag** expresses a fact by its presence alone, such as eligibility to race.

**[Table](../../docs/query/introduction.md#whole-tables)**. A collection of rows with the same fields, one column per field. An archetype manages a shared table’s rows, one per entity. An entity that owns a whole table manages its rows as one trait value. Those rows have no separate identity.

**[Archetype](../../docs/advanced/query-modifiers.md#row-and-archetype)**. A group of entities in one world with the same set of table traits. Gaining or losing a table trait changes an entity’s archetype. Changing a trait’s value leaves it in the same group.

**[Storage](../../docs/trait/introduction.md#storage)**. How a world organizes trait data. Table storage groups records by archetype. An entity can gain or lose a sparse trait without changing archetypes.

**[Relation](../../docs/advanced/relations.md)**. A directed link between entities, such as a car’s link to its driver. The link can carry data of its own.

**[Identifier](../../docs/advanced/identifiers.md)**. A way to find entities by a key, such as a car’s race number. An exclusive key identifies at most one entity in its scope. A shared key can identify several.

**[Machine](../../docs/advanced/machines.md)**. A set of states and the allowed **transitions** between them. Each state is a trait. A car can be ready, racing or finished, one state at a time.

**[Query](../../docs/query/introduction.md)**. A set of conditions for selecting entities in a world. A query for cars still racing can match cars across several archetypes.

**[View](../../docs/query/introduction.md#query-views)**. A sequence of entities, such as the cars matching a query or the cars in starting order.

**[Hook](../../docs/advanced/events.md)**. A point in a lifecycle where you can respond to an event. A **subscription** links a response to that hook until you unsubscribe.

**[Command](../../docs/world/introduction.md#deferring-changes)**. A request to change the world, such as adding a car to a race. The world can apply the change immediately or defer it.

**[System](../../docs/world/introduction.md#systems)**. A unit of work that reads or updates a world.

**[Actions](../../README.md#mutate-world-with-actions)**. Named operations for a world. An action to start a race can issue a command for each ready car to begin racing.

**[Compiler](../../docs/frameworks/vite.md#optimizing-systems)**. A tool that makes systems and actions more efficient while preserving their behavior. Koota optimizes operations whose semantics it defines.
