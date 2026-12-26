import { getArchetypeTraits } from '../../../archetypes/archetypes';
import { matchesTraitFilter } from '../../../traits/trait-info';
import { useWorldArchetypes } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { PageBody, PageHeader } from '../ui/page';
import { TextInput } from '../ui/text-input';
import { useKeptState } from '../ui/use-kept-state';
import { ArchetypeList } from './archetype-list';

/** What the world is made of. */
export function WorldArchetypeList() {
  const archetypes = useWorldArchetypes(useAppWorld());
  const [text, setText] = useKeptState('search', '');
  const matches = archetypes.filter(
    (archetype) =>
      text === '' || getArchetypeTraits(archetype).some((trait) => matchesTraitFilter(trait, text))
  );

  return (
    <>
      <PageHeader>
        <TextInput value={text} onChange={setText} placeholder="Search by trait" />
      </PageHeader>
      <PageBody>
        <ArchetypeList archetypes={matches} />
      </PageBody>
    </>
  );
}
