import type { Subscription } from '../../../subscriptions/subscriptions';
import { Info, InfoTerm, InfoText } from '../ui/info';
import { Section } from '../ui/page';
import { Row, RowCount, RowIcon, RowKey, RowMeta } from '../ui/row';

export function SubscriptionInfo() {
  return (
    <Info label="About subscriptions">
      <InfoText>
        Callbacks that Koota calls for the app, such as from onAdd or a React hook. Spawning,
        destroying, adding and removing take a slower path for a trait that has any.
      </InfoText>
      <InfoTerm term="per entity">
        Each follows a single entity, as useTrait does. The number is how many entities.
      </InfoTerm>
    </Info>
  );
}

export function countSubscriptions(subscriptions: Subscription[]): number {
  return subscriptions.reduce((sum, { count }) => sum + count, 0);
}

/** The section of what a page is about, which is left out while nothing subscribes to that. */
export function Subscriptions({ subscriptions }: { subscriptions: Subscription[] }) {
  if (subscriptions.length === 0) return null;

  return (
    <Section
      label="Subscriptions"
      meta={countSubscriptions(subscriptions)}
      info={<SubscriptionInfo />}
    >
      {subscriptions.map(({ event, count, perEntity }) => (
        <Row key={`${event} ${perEntity}`}>
          <RowIcon />
          <RowKey>{event}</RowKey>
          {perEntity && <RowMeta>per entity</RowMeta>}
          <RowCount>{count}</RowCount>
        </Row>
      ))}
    </Section>
  );
}
