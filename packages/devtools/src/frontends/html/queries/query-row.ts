import { ShowsQuery } from '../../../navigation/traits';
import { getQueryName, type Query } from '../../../queries/queries';
import { followQueryCount } from '../app-data';
import { getAppWorld } from '../app-world';
import { followPicked, getNavigation } from '../navigation';
import { QueryIcon } from '../ui/icons';
import { Row, RowCount, RowIcon, RowName } from '../ui/row';
import type { Child } from '../ui/view';

interface QueryRowProps {
  query: Query;
  /** Lines the name up with those of traits. */
  amongTraits?: boolean;
}

/** A query with how many entities it finds, or with what the list has to say about it instead. */
export function QueryRow({ query, amongTraits }: QueryRowProps, detail?: Child): HTMLElement {
  const world = getAppWorld();
  const { openQuery } = getNavigation();
  const picked = followPicked(ShowsQuery);

  return Row(
    { active: () => picked()?.query === query, onclick: () => openQuery(query) },
    RowIcon(QueryIcon(), { wide: amongTraits }),
    RowName(() => getQueryName(world, query)),
    detail ?? RowCount(followQueryCount(world, query))
  );
}
