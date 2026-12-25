import { useState } from 'react';
import { getQueryName, type Query } from '../../../queries/queries';
import { useWorldQueries } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { TextInput } from '../ui/text-input';
import { Toolbar } from '../ui/toolbar';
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
  const [text, setText] = useState('');
  const matches = queries.filter((query) =>
    getQueryName(world, query).toLowerCase().includes(text.toLowerCase())
  );

  return (
    <>
      <Toolbar>
        <TextInput value={text} onChange={setText} placeholder="Search by trait" />
      </Toolbar>
      <QueryList queries={matches} />
    </>
  );
}
