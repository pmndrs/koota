import { getQueryName, type Query, readQueryCount } from '../../model/queries';
import { useSend } from '../../state/use-nav';
import { useWorld } from '../../state/use-world';
import { QueryIcon } from '../../ui/icons';
import { Row, RowCount, RowIcon, RowName } from '../../ui/row';

export function QueryRow({ query }: { query: Query }) {
  const world = useWorld();
  const send = useSend();
  const name = getQueryName(world, query);

  return (
    <Row title={name} onClick={() => send({ type: 'open-query', query })}>
      <RowIcon>
        <QueryIcon />
      </RowIcon>
      <RowName>{name}</RowName>
      <RowCount>{readQueryCount(world, query)}</RowCount>
    </Row>
  );
}
