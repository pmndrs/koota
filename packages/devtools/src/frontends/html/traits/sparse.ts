import type { Entity, World } from '@koota/core';
import { readSparseCounts } from '../../../entities/membership';
import { getTraitName } from '../../../traits/trait-info';
import { formatAmount, formatCount } from '../ui/format-count';
import { Info, InfoNote, InfoText } from '../ui/info';
import type { Child } from '../ui/view';

/** The sparse traits of the entities in some rows, by the one that most of them have. */
export function describeSparse(world: World, entities: readonly Entity[]) {
  const counts = [...readSparseCounts(world, entities)].sort((a, b) => b[1] - a[1]);
  // The last of them can have gone since the marks were drawn.
  if (counts.length === 0) return '';
  const [[trait, count], ...others] = counts;
  const text = `${getTraitName(trait)}, ${formatCount(count)} of ${formatAmount(entities.length, 'row')}`;
  return others.length > 0 ? `${text}, ${formatAmount(others.length, 'more trait')}` : text;
}

export function SparseInfo(): Child {
  return Info('About sparse', () => [
    InfoText(
      'A sparse trait is stored by entity, outside of the tables. It is cheap to add and remove, ',
      'but slower to query.'
    ),
    InfoNote('Purple is entities that have it, grey is those without.'),
  ]);
}
