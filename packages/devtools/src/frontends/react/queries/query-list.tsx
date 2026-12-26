import { getQueryName, type Query } from '../../../queries/queries';
import { useWorldQueries } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { PageBody, PageHeader } from '../ui/page';
import { TextInput } from '../ui/text-input';
import { useKeptState } from '../ui/use-kept-state';
import { VirtualList } from '../ui/virtual-list';
import { QueryRow } from './query-row';

export function QueryList({ queries }: { queries: Query[] }) {
  return (
    <VirtualList
      items={queries}
      keyOf={(query) => query.hash}
      renderRow={(query) => <QueryRow query={query} />}
      emptyMessage="No queries"
    />
  );
}

/** Every query the app has run, in the order it first ran them. */
export function WorldQueryList() {
  const world = useAppWorld();
  const queries = useWorldQueries(world);
  const [text, setText] = useKeptState('search', '');
  const matches = queries.filter((query) =>
    getQueryName(world, query).toLowerCase().includes(text.toLowerCase())
  );

  return (
    <>
      <PageHeader>
        <TextInput value={text} onChange={setText} placeholder="Search by trait" />
      </PageHeader>
      <PageBody>
        <QueryList queries={matches} />
      </PageBody>
    </>
  );
}
