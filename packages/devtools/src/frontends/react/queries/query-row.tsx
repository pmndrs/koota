import { useActions } from '@koota/react';
import { getQueryName, type Query, readQueryCount } from '../../../queries/queries';
import { navigationActions } from '../../../navigation/actions';
import { useAppWorld } from '../use-app-world';
import { QueryIcon } from '../ui/icons';
import { Row, RowCount, RowIcon, RowName } from '../ui/row';

export function QueryRow({ query }: { query: Query }) {
  const world = useAppWorld();
  const { openQuery } = useActions(navigationActions);
  const name = getQueryName(world, query);

  return (
    <Row onClick={() => openQuery(query)}>
      <RowIcon>
        <QueryIcon />
      </RowIcon>
      <RowName>{name}</RowName>
      <RowCount>{readQueryCount(world, query)}</RowCount>
    </Row>
  );
}
