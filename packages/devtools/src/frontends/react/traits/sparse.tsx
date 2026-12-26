import type { Entity, World } from '@koota/core';
import { readSparseCounts } from '../../../entities/membership';
import { getTraitName } from '../../../traits/trait-info';
import { formatAmount, formatCount } from '../ui/format-count';
import { Info, InfoNote, InfoText } from '../ui/info';

/** The sparse traits of the entities in some rows, by the one that most of them have. */
export function describeSparse(world: World, entities: readonly Entity[]) {
  const [[trait, count], ...others] = readSparseCounts(world, entities);
  const text = `${getTraitName(trait)}, ${formatCount(count)} of ${formatAmount(entities.length, 'row')}`;
  return others.length > 0 ? `${text}, ${formatAmount(others.length, 'more trait')}` : text;
}

export function SparseInfo() {
  return (
    <Info label="About sparse">
      <InfoText>
        A sparse trait is stored by entity, outside of the tables. It is cheap to add and remove, but
        slower to query.
      </InfoText>
      <InfoNote>Purple marks entities that have it.</InfoNote>
    </Info>
  );
}
