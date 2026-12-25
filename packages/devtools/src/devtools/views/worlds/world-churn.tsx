import { getTraitName, getTraitType } from '../../model/trait-info';
import { useSend } from '../../state/use-nav';
import { useWorldChurn } from '../../state/use-world-data';
import { useWorld } from '../../state/use-world';
import { Level } from '../../ui/bar';
import { Fold } from '../../ui/fold';
import { formatCount, formatPercent } from '../../ui/format-count';
import { Link } from '../../ui/link';
import { Section } from '../../ui/page';
import { Empty, RowCount, RowName, RowStack } from '../../ui/row';
import { ChurnInfo, ChurnSigns } from '../traits/trait-churn';
import { TraitTypeBadge } from '../traits/trait-type-badge';

/**
 * The traits that churn now, each open to what it churns by. It is there for a calm world too, or
 * the sections below would move whenever a trait starts or stops.
 */
export function WorldChurn() {
  const send = useSend();
  const churning = useWorldChurn(useWorld()).filter(({ level }) => level > 0);

  return (
    <Section
      label="Churning"
      meta={formatCount(churning.length)}
      info={<ChurnInfo />}
      defaultOpen={false}
    >
      {churning.length === 0 && <Empty>No traits</Empty>}
      {churning.map((churn) => (
        <Fold
          key={churn.trait.id}
          tall
          row={
            <RowStack bar={<Level value={churn.level} />}>
              <TraitTypeBadge type={getTraitType(churn.trait)} />
              <RowName>
                <Link onClick={() => send({ type: 'open-trait', trait: churn.trait })}>
                  {getTraitName(churn.trait)}
                </Link>
              </RowName>
              <RowCount>{formatPercent(churn.level)}</RowCount>
            </RowStack>
          }
        >
          <ChurnSigns churn={churn} />
        </Fold>
      ))}
    </Section>
  );
}
