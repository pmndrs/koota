import type { Trait } from '@koota/core';
import type { ReactNode } from 'react';
import { ShowsTrait } from '../../../navigation/traits';
import { formatSourceTitle } from '../../../source/source';
import { getTraitName, getTraitSource, getTraitType } from '../../../traits/trait-info';
import { useNavigation, usePicked } from '../use-navigation';
import { Row, RowName, RowStack } from '../ui/row';
import { TraitTypeBadge } from './trait-type-badge';

interface TraitRowProps {
  trait: Trait;
  /** Opens the trait when it is left out. */
  onSelect?: () => void;
  disabled?: boolean;
  /** What the list has to say about the trait, after its name. */
  children?: ReactNode;
  /** Goes below the name. */
  bar?: ReactNode;
}

export function TraitRow({ trait, onSelect, disabled, children, bar }: TraitRowProps) {
  const { openTrait } = useNavigation();
  const source = getTraitSource(trait);

  const content = (
    <>
      <TraitTypeBadge type={getTraitType(trait)} />
      <RowName>{getTraitName(trait)}</RowName>
      {children}
    </>
  );

  return (
    <Row
      active={usePicked(ShowsTrait)?.trait === trait}
      tall={bar !== undefined}
      onClick={onSelect ?? (() => openTrait(trait))}
      disabled={disabled}
      title={source && formatSourceTitle(source)}
    >
      {bar ? <RowStack bar={bar}>{content}</RowStack> : content}
    </Row>
  );
}
