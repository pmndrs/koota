import { ShowsQuery } from '../../../navigation/traits';
import { findsNothing, getQueryName, type Query } from '../../../queries/queries';
import { followQueryCount } from '../app-data';
import { getAppWorld } from '../app-world';
import { followPicked, getNavigation } from '../navigation';
import { createEmptyCheck } from '../ui/empty-check';
import { Row, RowCount, RowIcon, RowName } from '../ui/row';
import type { Child } from '../ui/view';
import { QueryGlyph } from './query-glyph';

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
  const getCount = followQueryCount(world, query);
  const isEmpty = createEmptyCheck<Query>();
  const quiet = () => !detail && isEmpty(query, findsNothing(query, getCount()));

  return Row(
    { active: () => picked()?.query === query, onclick: () => openQuery(query) },
    RowIcon(QueryGlyph(quiet), { wide: amongTraits }),
    RowName(() => getQueryName(world, query), { quiet }),
    detail ?? RowCount(getCount)
  );
}
