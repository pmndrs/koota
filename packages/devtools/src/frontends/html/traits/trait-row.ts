import type { Trait } from '@koota/core';
import { ShowsTrait } from '../../../navigation/traits';
import { formatSourceTitle } from '../../../source/source';
import { getTraitName, getTraitSource, getTraitType } from '../../../traits/trait-info';
import { followPicked, getNavigation } from '../navigation';
import { Row, RowName, RowStack } from '../ui/row';
import type { Child, Live } from '../ui/view';
import { TraitTypeBadge } from './trait-type-badge';

interface TraitRowProps {
  trait: Trait;
  /** Opens the trait when it is left out. */
  onSelect?: () => void;
  disabled?: Live<boolean>;
  /** For a trait that nothing has. */
  quiet?: Live<boolean>;
  /** Goes below the name. */
  bar?: Child;
}

/** A trait, with what the list has to say about it after its name. */
export function TraitRow(
  { trait, onSelect, disabled, quiet, bar }: TraitRowProps,
  ...children: Child[]
): HTMLElement {
  const { openTrait } = getNavigation();
  const picked = followPicked(ShowsTrait);
  const source = getTraitSource(trait);
  const content = [
    TraitTypeBadge(getTraitType(trait), quiet),
    RowName(getTraitName(trait), { quiet }),
    ...children,
  ];

  return Row(
    {
      active: () => picked()?.trait === trait,
      tall: bar !== undefined,
      onclick: onSelect ?? (() => openTrait(trait)),
      disabled,
      title: source && formatSourceTitle(source),
    },
    bar ? RowStack({ bar }, ...content) : content
  );
}
