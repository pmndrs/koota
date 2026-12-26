import { useState } from 'react';
import { getArchetypeTraits } from '../../../archetypes/archetypes';
import { matchesTraitFilter } from '../../../traits/trait-info';
import { useWorldArchetypes } from '../use-app-data';
import { SplitToggle } from '../split-toggle';
import { useAppWorld } from '../use-app-world';
import { useNavigation } from '../use-navigation';
import { Button } from '../ui/button';
import { FitIcon, GraphIcon, ListIcon } from '../ui/icons';
import { PageBody, PageHeader, PageView } from '../ui/page';
import { TextInput } from '../ui/text-input';
import { useKeptState } from '../ui/use-kept-state';
import { ArchetypeGraph } from './archetype-graph';
import { ArchetypeList } from './archetype-list';

/** What the world is made of, as a graph of the tables in use or as a list of every archetype. */
export function WorldArchetypes({ isGraph }: { isGraph: boolean }) {
  const archetypes = useWorldArchetypes(useAppWorld());
  const { showGraph } = useNavigation();
  const [text, setText] = useKeptState('search', '');
  const [fitSignal, setFitSignal] = useState(0);
  const matches = archetypes.filter(
    (archetype) =>
      text === '' || getArchetypeTraits(archetype).some((trait) => matchesTraitFilter(trait, text))
  );

  return (
    <>
      <PageHeader>
        <Button icon active={isGraph} tooltip="Graph" onClick={() => showGraph(true)}>
          <GraphIcon />
        </Button>
        <Button icon active={!isGraph} tooltip="List" onClick={() => showGraph(false)}>
          <ListIcon />
        </Button>
        <TextInput value={text} onChange={setText} placeholder="Search by trait" />
        {isGraph && (
          <>
            <Button icon tooltip="Fit to view" onClick={() => setFitSignal(fitSignal + 1)}>
              <FitIcon />
            </Button>
            <SplitToggle />
          </>
        )}
      </PageHeader>
      {isGraph ? (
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
