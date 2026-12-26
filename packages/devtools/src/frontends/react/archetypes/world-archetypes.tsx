import { useState } from 'react';
import { getArchetypeTraits } from '../../../archetypes/archetypes';
import { matchesTraitFilter } from '../../../traits/trait-info';
import { useWorldArchetypes } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { Button } from '../ui/button';
import { FitIcon, GraphIcon, ListIcon } from '../ui/icons';
import { PageBody, PageHeader, PageView } from '../ui/page';
import { TextInput } from '../ui/text-input';
import { useKeptState } from '../ui/use-kept-state';
import { ArchetypeGraph } from './archetype-graph';
import { ArchetypeList } from './archetype-list';

/** What the world is made of, as a graph of the tables in use or as a list of every archetype. */
export function WorldArchetypes() {
  const archetypes = useWorldArchetypes(useAppWorld());
  const [mode, setMode] = useKeptState<'graph' | 'list'>('mode', 'graph');
  const [text, setText] = useKeptState('search', '');
  const [fitSignal, setFitSignal] = useState(0);
  const matches = archetypes.filter(
    (archetype) =>
      text === '' || getArchetypeTraits(archetype).some((trait) => matchesTraitFilter(trait, text))
  );

  return (
    <>
      <PageHeader>
        <Button icon active={mode === 'graph'} tooltip="Graph" onClick={() => setMode('graph')}>
          <GraphIcon />
        </Button>
        <Button icon active={mode === 'list'} tooltip="List" onClick={() => setMode('list')}>
          <ListIcon />
        </Button>
        <TextInput value={text} onChange={setText} placeholder="Search by trait" />
        {mode === 'graph' && (
          <Button icon tooltip="Fit to view" onClick={() => setFitSignal(fitSignal + 1)}>
            <FitIcon />
          </Button>
        )}
      </PageHeader>
      {mode === 'graph' ? (
        <PageView>
          <ArchetypeGraph archetypes={archetypes} matches={matches} fitSignal={fitSignal} />
        </PageView>
      ) : (
        <PageBody>
          <ArchetypeList archetypes={matches} />
        </PageBody>
      )}
    </>
  );
}
