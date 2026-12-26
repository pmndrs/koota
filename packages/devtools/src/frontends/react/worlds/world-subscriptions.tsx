import type { Subscribed } from '../../../subscriptions/subscriptions';
import { EntityGlyph } from '../entities/entity-glyph';
import { QueryRow } from '../queries/query-row';
import { countSubscriptions, SubscriptionInfo } from '../subscriptions/subscription-list';
import { TraitRow } from '../traits/trait-row';
import { Section } from '../ui/page';
import { Empty, Row, RowCount, RowIcon, RowMeta, RowName } from '../ui/row';
import { useWorldSubscribed } from '../use-app-data';
import { useAppWorld } from '../use-app-world';

function SubscribedRow({ trait, query, subscriptions }: Subscribed) {
  const events = [...new Set(subscriptions.map(({ event }) => event))];
  const detail = (
    <>
      <RowMeta>{events.join(' ')}</RowMeta>
      <RowCount>{countSubscriptions(subscriptions)}</RowCount>
    </>
  );

  if (trait) return <TraitRow trait={trait}>{detail}</TraitRow>;
  if (query) {
    return (
      <QueryRow query={query} amongTraits>
        {detail}
      </QueryRow>
    );
  }
  return (
    <Row>
      <RowIcon wide>
        <EntityGlyph isWorld />
      </RowIcon>
      <RowName>World</RowName>
      {detail}
    </Row>
  );
}

/** Whatever has subscriptions. It is always there, since they come and go with the views of an app. */
export function WorldSubscriptions() {
  const subscribed = useWorldSubscribed(useAppWorld());

  return (
    <Section
      label="Subscriptions"
      meta={countSubscriptions(subscribed.flatMap(({ subscriptions }) => subscriptions))}
      info={<SubscriptionInfo />}
      defaultOpen={false}
    >
      {subscribed.length === 0 && <Empty>No subscriptions</Empty>}
      {subscribed.map((subscribed) => (
        <SubscribedRow
          key={subscribed.trait?.id ?? subscribed.query?.hash ?? 'world'}
          {...subscribed}
        />
      ))}
    </Section>
  );
}
