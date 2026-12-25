import type { Trait } from '@koota/core';
import type { ReactNode } from 'react';
import { formatSourceTitle } from '../../model/debug-source';
import { getTraitName, getTraitSource, getTraitType } from '../../model/trait-info';
import { useSend } from '../../state/use-nav';
import { Row, RowName, RowStack } from '../../ui/row';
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
  const send = useSend();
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
      tall={bar !== undefined}
      onClick={onSelect ?? (() => send({ type: 'open-trait', trait }))}
      disabled={disabled}
      title={source && formatSourceTitle(source)}
    >
      {bar ? <RowStack bar={bar}>{content}</RowStack> : content}
    </Row>
  );
}
