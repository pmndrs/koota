import { useState } from 'react';
import { getArchetypeTraits } from '../../../archetypes/archetypes';
import { matchesTraitFilter } from '../../../traits/trait-info';
import { useWorldArchetypes } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { TextInput } from '../ui/text-input';
import { Toolbar } from '../ui/toolbar';
import { ArchetypeList } from './archetype-list';

/** What the world is made of. */
export function WorldArchetypeList() {
  const archetypes = useWorldArchetypes(useAppWorld());
  const [text, setText] = useState('');
  const matches = archetypes.filter(
    (archetype) =>
      text === '' || getArchetypeTraits(archetype).some((trait) => matchesTraitFilter(trait, text))
  );

  return (
    <>
      <Toolbar>
        <TextInput value={text} onChange={setText} placeholder="Search by trait" />
      </Toolbar>
      <ArchetypeList archetypes={matches} />
    </>
  );
}
