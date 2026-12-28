import { type ArchetypeStep, joinArchetypes } from '../../../archetypes/archetype-steps';
import { type Archetype, getArchetypeTraits, hasArchetype } from '../../../archetypes/archetypes';
import { getTraitName } from '../../../traits/trait-info';
import { followList } from '../app-data';
import { getAppWorld } from '../app-world';
import { getNavigation } from '../navigation';
import { Branch } from '../ui/branch';
import { h } from '../ui/element';
import { createKeptState } from '../ui/kept-state';
import { derive } from '../ui/refresh';
import { Row, RowCount, RowName } from '../ui/row';
import { type Child, each, when } from '../ui/view';
import styles from './archetype-steps.module.css';
import { listTreeRows, type Place } from './tree-rows';

/** The last six archetypes that something was in, in the order it first came to them. */
function followVisited(getCurrent: () => Archetype | null): () => Archetype[] {
  const world = getAppWorld();
  /** Each with a number that is higher the later it was last in there. */
  const visits = createKeptState('visits', new Map<Archetype, number>())();
  return followList(() => {
    const current = getCurrent();
    for (const archetype of visits.keys()) {
      if (!hasArchetype(world, archetype)) visits.delete(archetype);
    }
    if (current) visits.set(current, Math.max(0, ...visits.values()) + 1);
    if (visits.size > 6) {
      const oldest = Math.min(...visits.values());
      for (const [archetype, visit] of visits) if (visit === oldest) visits.delete(archetype);
    }
    return [...visits.keys()];
  });
}

/**
 * The archetype that an entity is in, among those it was in since its page was opened. Every step
 * down names the traits it adds, so an entity that gains and loses them moves up and down a tree
 * that stays the same.
 */
export function ArchetypeSteps(getCurrent: () => Archetype | null): Child {
  const world = getAppWorld();
  const visited = followVisited(getCurrent);
  const getRows = derive(
    () => [visited()],
    (archetypes) => listTreeRows<ArchetypeStep>(joinArchetypes(world, archetypes))
  );
  return h(
    'div',
    { class: styles.steps },
    each(
      getRows,
      ({ node }) => node.archetype,
      // A step is another one once it has another place among the others.
      (_, live) => when(live, ({ node, place }) => StepRow(node, place, getCurrent))
    )
  );
}

function StepRow(
  { archetype, names, children }: ArchetypeStep,
  place: Place | null,
  getCurrent: () => Archetype | null
): HTMLElement {
  const { openArchetype } = getNavigation();
  const isCurrent = () => archetype !== null && archetype === getCurrent();

  return Row(
    archetype
      ? {
          title: getArchetypeTraits(archetype).map(getTraitName).join(', '),
          onclick: () => openArchetype(archetype),
        }
      : {},
    Branch({
      levels: place?.levels ?? [],
      isNext: place?.isNext,
      hasChildren: children.length > 0,
      isFilled: isCurrent,
      isFaint: archetype === null,
    }),
    RowName(names.join(' ') || 'No table traits', {
      soft: true,
      quiet: () => !isCurrent(),
      added: place !== null,
    }),
    archetype && RowCount(() => archetype.entities.length)
  );
}
