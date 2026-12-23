import type { Trait } from '@koota/core';
import type { ReactNode } from 'react';
import { formatSourceTitle } from '../../model/debug-source';
import { getTraitName, getTraitSource, getTraitType } from '../../model/trait-info';
import { Row, RowName } from '../../ui/row';
import { TraitTypeBadge } from './trait-type-badge';

interface TraitRowProps {
  trait: Trait;
  onSelect: (trait: Trait) => void;
  disabled?: boolean;
  /** What the list has to say about the trait, after its name. */
  children?: ReactNode;
}

export function TraitRow({ trait, onSelect, disabled, children }: TraitRowProps) {
  const source = getTraitSource(trait);

  return (
    <Row
      onClick={() => onSelect(trait)}
      disabled={disabled}
      title={source && formatSourceTitle(source)}
    >
      <TraitTypeBadge type={getTraitType(trait)} />
      <RowName>{getTraitName(trait)}</RowName>
      {children}
    </Row>
  );
}
