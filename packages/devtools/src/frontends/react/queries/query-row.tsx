import type { ReactNode } from 'react';
import { ShowsQuery } from '../../../navigation/traits';
import { getQueryName, type Query } from '../../../queries/queries';
import { useLive, useQueryCount } from '../use-app-data';
import { useNavigation, usePicked } from '../use-navigation';
import { useAppWorld } from '../use-app-world';
import { QueryIcon } from '../ui/icons';
import { Row, RowCount, RowIcon, RowName } from '../ui/row';

interface QueryRowProps {
  query: Query;
  /** What the list has to say about the query, in place of how many entities it finds. */
  children?: ReactNode;
  /** Lines the name up with those of traits. */
  amongTraits?: boolean;
}

function QueryCount({ query }: { query: Query }) {
  return <RowCount>{useQueryCount(useAppWorld(), query)}</RowCount>;
}

export function QueryRow({ query, children, amongTraits }: QueryRowProps) {
  const world = useAppWorld();
  const { openQuery } = useNavigation();
  const name = useLive(() => getQueryName(world, query));

  return (
    <Row active={usePicked(ShowsQuery)?.query === query} onClick={() => openQuery(query)}>
      <RowIcon wide={amongTraits}>
        <QueryIcon />
      </RowIcon>
      <RowName>{name}</RowName>
      {children ?? <QueryCount query={query} />}
    </Row>
  );
}
