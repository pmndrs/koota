import { getTraitName, getTraitType } from '../../../traits/trait-info';
import { useNavigation } from '../use-navigation';
import { useWorldChurn } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { Level } from '../ui/bar';
import { Fold } from '../ui/fold';
import { formatPercent } from '../ui/format-count';
import { Link } from '../ui/link';
import { Section } from '../ui/page';
import { Empty, RowCount, RowName, RowStack } from '../ui/row';
import { ChurnInfo, ChurnSigns } from '../traits/trait-churn';
import { TraitTypeBadge } from '../traits/trait-type-badge';

/**
 * The traits that churn now, each open to what it churns by. It is there for a calm world too, or
 * the sections below would move whenever a trait starts or stops.
 */
export function WorldChurn() {
  const churning = useWorldChurn(useAppWorld()).filter(({ level }) => level > 0);

  return (
    <Section label="Churning" meta={churning.length} info={<ChurnInfo />} defaultOpen={false}>
      <ChurnList churning={churning} />
    </Section>
  );
}

function ChurnList({ churning }: { churning: ReturnType<typeof useWorldChurn> }) {
  const { openTrait } = useNavigation();
  if (churning.length === 0) return <Empty>No traits</Empty>;

  return churning.map((churn) => (
    <Fold
      key={churn.trait.id}
      tall
      row={
        <RowStack bar={<Level value={churn.level} />}>
          <TraitTypeBadge type={getTraitType(churn.trait)} />
          <RowName>
            <Link onClick={() => openTrait(churn.trait)}>{getTraitName(churn.trait)}</Link>
          </RowName>
          <RowCount>{formatPercent(churn.level)}</RowCount>
        </RowStack>
      }
    >
      <ChurnSigns churn={churn} />
    </Fold>
  ));
}
