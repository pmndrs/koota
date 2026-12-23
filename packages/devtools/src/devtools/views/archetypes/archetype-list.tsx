import { useState } from 'react';
import { type Archetype, getArchetypeTraits } from '../../model/archetypes';
import { matchesTraitFilter } from '../../model/trait-info';
import { useWorldArchetypes } from '../../state/use-world-data';
import { useWorld } from '../../state/use-world';
import { Section } from '../../ui/page';
import { TextInput } from '../../ui/text-input';
import { Toolbar } from '../../ui/toolbar';
import { VirtualList } from '../../ui/virtual-list';
import { ArchetypeRow } from './archetype-row';

export function ArchetypeList({ archetypes }: { archetypes: Archetype[] }) {
  return (
    <VirtualList
      items={archetypes}
      keyOf={(archetype) => archetype.id}
      renderRow={(archetype) => <ArchetypeRow archetype={archetype} />}
      emptyMessage="No archetypes"
    />
  );
}

/** What the world is made of. Archetypes that nothing is in now are folded away. */
export function WorldArchetypeList() {
  const archetypes = useWorldArchetypes(useWorld());
  const [text, setText] = useState('');
  const matches = archetypes.filter(
    (archetype) =>
      text === '' || getArchetypeTraits(archetype).some((trait) => matchesTraitFilter(trait, text))
  );
  const empty = matches.filter(({ entities }) => entities.length === 0);

  return (
    <>
      <Toolbar>
        <TextInput value={text} onChange={setText} placeholder="Search by trait" />
      </Toolbar>
      <ArchetypeList archetypes={matches.slice(0, matches.length - empty.length)} />
      {empty.length > 0 && (
        <Section label="Empty" summary={String(empty.length)}>
          <ArchetypeList archetypes={empty} />
        </Section>
      )}
    </>
  );
}
