import type { ChurnSign } from '@koota/core/src/trait/churn';
import type { Churn } from '../../model/churn';
import { Level } from '../../ui/bar';
import { formatCount } from '../../ui/format-count';
import { Info, InfoNote, InfoTerm, InfoText } from '../../ui/info';
import { Row, RowCount, RowIcon, RowKey, RowName, RowStack } from '../../ui/row';

/** Says what churn is and what comes of it. */
export function ChurnInfo() {
  return (
    <Info label="About churn">
      <InfoText>
        A trait churns when it keeps moving its entities between tables. Once it churns too much,
        Koota makes it sparse, so adding and removing it gets cheap. It does so while your app runs.
      </InfoText>
      <InfoTerm term="removals">
        How often entities lost it lately. This fades when it stops.
      </InfoTerm>
      <InfoTerm term="small tables">How many small tables a tag splits entities into.</InfoTerm>
      <InfoNote>The first of them to fill up makes it sparse.</InfoNote>
    </Info>
  );
}

function Sign({ label, title, sign }: { label: string; title: string; sign: ChurnSign }) {
  return (
    <Row tall title={title}>
      <RowIcon />
      <RowStack bar={<Level value={sign.count / sign.limit} />}>
        <RowName>
          <RowKey>{label}</RowKey>
        </RowName>
        <RowCount>
          {formatCount(sign.count)} of {formatCount(sign.limit)}
        </RowCount>
      </RowStack>
    </Row>
  );
}

/** Each sign that a trait churns, and how close it is to moving the trait. */
export function ChurnSigns({ churn }: { churn: Churn }) {
  const { removals, smallTables, isKept } = churn;
  return (
    <>
      <Sign
        label="removals"
        title="The limit is twice the entities that have the trait, and at least 64"
        sign={removals}
      />
      {smallTables && (
        <Sign
          label="small tables"
          title="Koota looks at these when the tables or entities of the world double"
          sign={smallTables}
        />
      )}
      {isKept && (
        <Row title="It uses tables() on the trait">
          <RowIcon />
          <RowKey>kept in tables by a query</RowKey>
        </Row>
      )}
    </>
  );
}
