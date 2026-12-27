import { getArchetypeTraits } from '../../../archetypes/archetypes';
import { graphActions } from '../../../graph/actions';
import { matchesTraitFilter } from '../../../traits/trait-info';
import { followArchetypes } from '../app-data';
import { getAppWorld } from '../app-world';
import { getNavigation } from '../navigation';
import { getDevtools } from '../panel';
import { SplitToggle } from '../split-toggle';
import { Button } from '../ui/button';
import { FitIcon, GraphIcon, ListIcon } from '../ui/icons';
import { createKeptState } from '../ui/kept-state';
import { PageBody, PageHeader, PageView } from '../ui/page';
import { derive } from '../ui/refresh';
import { TextInput } from '../ui/text-input';
import { type Child, when } from '../ui/view';
import { ArchetypeGraph } from './archetype-graph';
import { ArchetypeList } from './archetype-list';

/** What the world is made of, as a graph of the tables in use or as a list of every archetype. */
export function WorldArchetypes(isGraph: () => boolean): Child {
  const { showGraph } = getNavigation();
  const { fit } = graphActions(getDevtools());
  const archetypes = followArchetypes(getAppWorld());
  const text = createKeptState('search', '');
  const matches = derive(
    () => [archetypes(), text()],
    (archetypes, text) =>
      archetypes.filter(
        (archetype) =>
          text === '' ||
          getArchetypeTraits(archetype).some((trait) => matchesTraitFilter(trait, text))
      )
  );

  return [
    PageHeader(
      {},
      Button(
        { icon: true, active: isGraph, tooltip: 'Graph', onclick: () => showGraph(true) },
        GraphIcon()
      ),
      Button(
        {
          icon: true,
          active: () => !isGraph(),
          tooltip: 'List',
          onclick: () => showGraph(false),
        },
        ListIcon()
      ),
      TextInput({ text, placeholder: 'Search by trait' }),
      when(isGraph, () => [
        Button({ icon: true, tooltip: 'Fit to view', onclick: () => fit() }, FitIcon()),
        SplitToggle(),
      ])
    ),
    when(
      isGraph,
      () => PageView(ArchetypeGraph({ archetypes, matches })),
      () => PageBody({}, () => ArchetypeList({ archetypes: matches }))
    ),
  ];
}
