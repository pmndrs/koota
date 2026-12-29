import type { Churn } from '../../../traits/churn';
import { compareTraitNames, getTraitName, getTraitType } from '../../../traits/trait-info';
import { followChurn } from '../app-data';
import { getAppWorld } from '../app-world';
import { getNavigation } from '../navigation';
import { ChurnInfo, ChurnSigns } from '../traits/trait-churn';
import { TraitTypeBadge } from '../traits/trait-type-badge';
import { Level } from '../ui/bar';
import { Fold } from '../ui/fold';
import { formatPercent } from '../ui/format-count';
import { Link } from '../ui/link';
import { Section } from '../ui/page';
import { derive } from '../ui/refresh';
import { Empty, RowCount, RowName, RowStack } from '../ui/row';
import { type Child, each, when } from '../ui/view';

/**
 * The traits that churn now, each open to what it churns by. It is there for a calm world too, or
 * the sections below would move whenever a trait starts or stops.
 */
export function WorldChurn(): Child {
  const churn = followChurn(getAppWorld());
  // Those that churn the most come first.
  const getChurning = derive(
    () => [churn()],
    (churn) =>
      churn
        .filter(({ level }) => level > 0)
        .sort((a, b) => b.level - a.level || compareTraitNames(a.trait, b.trait))
  );

  return Section(
    {
      label: 'Churning',
      meta: () => getChurning().length,
      info: ChurnInfo(),
      defaultOpen: false,
    },
    () => [
      when(
        () => getChurning().length === 0,
        () => Empty('No traits')
      ),
      each(getChurning, ({ trait }) => trait, ChurnRow),
    ]
  );
}

function ChurnRow({ trait }: Churn, churn: () => Churn): Child {
  const { openTrait } = getNavigation();
  const getLevel = () => churn().level;

  return Fold(
    {
      tall: true,
      row: RowStack(
        { bar: Level(getLevel) },
        TraitTypeBadge(getTraitType(trait)),
        RowName(Link({ onclick: () => openTrait(trait) }, getTraitName(trait))),
        RowCount(() => formatPercent(getLevel()))
      ),
    },
    () => ChurnSigns(churn)
  );
}
