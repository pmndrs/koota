import type { ReactNode } from 'react';
import { ShowsQuery } from '../../../navigation/traits';
import { getQueryName, type Query, readQueryCount } from '../../../queries/queries';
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

export function QueryRow({ query, children, amongTraits }: QueryRowProps) {
  const world = useAppWorld();
  const { openQuery } = useNavigation();
  const name = getQueryName(world, query);

  return (
    <Row active={usePicked(ShowsQuery)?.query === query} onClick={() => openQuery(query)}>
      <RowIcon wide={amongTraits}>
        <QueryIcon />
      </RowIcon>
      <RowName>{name}</RowName>
      {children ?? <RowCount>{readQueryCount(world, query)}</RowCount>}
    </Row>
  );
}
