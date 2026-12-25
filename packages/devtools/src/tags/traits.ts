import { trait, type Trait } from '@koota/core';

// Hovering and selecting only flip these tags. Sparse storage keeps that from moving the
// entity to another archetype, so the panel never disturbs the app's tables.

/**
 * Tag trait added to entities when they are hovered in the devtools UI.
 * Apps can query this to show visual feedback, and add it to point the devtools at an entity.
 */
export const IsDevtoolsHovered = trait().setStorage('sparse');

/**
 * Tag trait added to entities when they are selected in the devtools UI.
 * Apps can query this to show visual feedback, and add it to open an entity in the devtools.
 * Only one entity has it at a time. Adding it to another takes it from the one before.
 */
export const IsDevtoolsSelected = trait().setStorage('sparse');

/**
 * Tag trait added to the world while inspecting is on in the devtools UI.
 * Apps can query this to tag the entity under the mouse as hovered, and as selected on a click.
 */
export const IsDevtoolsInspecting = trait().setStorage('sparse');

/**
 * Tag trait added to the world when any entity is being hovered in the devtools UI.
 */
export const IsDevtoolsHovering = trait().setStorage('sparse');

/**
 * Tag trait added to the world when any entity is selected in the devtools UI.
 */
export const IsDevtoolsSelecting = trait().setStorage('sparse');

/**
 * Tag trait added to the world when any entity is hovered or selected in the devtools UI.
 * Combines IsDevtoolsHovering and IsDevtoolsSelecting for convenience.
 */
export const IsDevtoolsHighlighting = trait().setStorage('sparse');

/** The panel leaves its own tags out of what it shows and of what makes it refresh. */
export const devtoolsTraits: ReadonlySet<Trait> = new Set<Trait>([
  IsDevtoolsHovered,
  IsDevtoolsSelected,
  IsDevtoolsInspecting,
  IsDevtoolsHovering,
  IsDevtoolsSelecting,
  IsDevtoolsHighlighting,
]);
