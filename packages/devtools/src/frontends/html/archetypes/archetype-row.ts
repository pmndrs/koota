import type { ArchetypeStep } from '../../../archetypes/archetype-steps';
import { type Archetype, getArchetypeTraits } from '../../../archetypes/archetypes';
import { ShowsArchetype } from '../../../navigation/traits';
import { getTraitName } from '../../../traits/trait-info';
import { followPicked, getNavigation } from '../navigation';
import { Branch } from '../ui/branch';
import { formatAmount } from '../ui/format-count';
import { Row, RowCount } from '../ui/row';
import type { Child } from '../ui/view';
import { ArchetypeNames } from './archetype-names';
import type { createExpandedTables } from './expanded-tables';
import type { Place } from './tree-rows';

interface ArchetypeRowProps {
  node: ArchetypeStep;
  place: Place | null;
  tables: ReturnType<typeof createExpandedTables>;
  /** How many entities to say are in there, which are all of them by default. */
  count?: () => number;
  /** Whether what the list is about is in there. */
  isFilled?: () => boolean;
  /** Whether entities only stop there on the way to an archetype below it. */
  isPassthrough?: () => boolean;
  /** What to end with in place of the count. */
  end?: Child;
  /** Opens the page of the archetype, for a row that has more to do then. */
  onOpen?: (archetype: Archetype) => void;
}

/** An archetype in any list: where it hangs below the others, the traits it adds and a count. */
export function ArchetypeRow(props: ArchetypeRowProps): HTMLElement {
  const { node, place, tables, isPassthrough = () => false } = props;
  const { archetype, names, children } = node;
  const { count = () => archetype?.entities.length ?? 0, isFilled = () => count() > 0 } = props;
  const { onOpen = getNavigation().openArchetype } = props;
  const picked = followPicked(ShowsArchetype);
  // No archetype that an entity is in has this id.
  const id = archetype?.id ?? 0;
  const traits = archetype && getArchetypeTraits(archetype).map(getTraitName).join(', ');
  const title = traits || 'No table traits';

  return Row(
    {
      tall: true,
      ...(archetype && {
        active: () => archetype === picked()?.archetype,
        title,
        'aria-label': () =>
          `${title}, ${isPassthrough() ? 'passthru' : formatAmount(count(), 'row')}`,
        onclick: () => onOpen(archetype),
      }),
    },
    Branch({
      levels: place?.levels ?? [],
      isNext: place?.isNext,
      hasChildren: children.length > 0,
      isFilled: () => isFilled() && !isPassthrough(),
      isPassthrough,
      isFaint: archetype === null,
    }),
    ArchetypeNames({
      names,
      isAdded: place !== null,
      isQuiet: () => !isFilled() || isPassthrough(),
      open: () => tables.expanded().has(id),
      onToggle: () => tables.toggle(id),
    }),
    props.end ?? (archetype && RowCount(count))
  );
}
