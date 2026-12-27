import type { Entity } from '@koota/core';
import { graphActions } from '../../../graph/actions';
import { type RelationRecord, resolveRelations } from '../../../relations/relation-graph';
import { followTraits } from '../app-data';
import { getAppWorld } from '../app-world';
import { getNavigation } from '../navigation';
import { getDevtools } from '../panel';
import { SplitToggle } from '../split-toggle';
import { Button } from '../ui/button';
import { Filter } from '../ui/filter';
import { FitIcon, GraphIcon, GroupIcon, TreeIcon } from '../ui/icons';
import { createKeptState } from '../ui/kept-state';
import { Option } from '../ui/option';
import { PageHeader, PageView } from '../ui/page';
import { derive, type State } from '../ui/refresh';
import { Empty } from '../ui/row';
import { ScrollArea } from '../ui/scroll-area';
import { Select } from '../ui/select';
import { Spacer } from '../ui/toolbar';
import { type Child, each, when } from '../ui/view';
import { RelationGraph } from './relation-graph';
import { RelationTree } from './relation-tree';

/**
 * How entities relate, as a graph of all relations or with one of them laid out as an outliner,
 * which suits those of parents and children.
 */
export function WorldRelations(isGraph: () => boolean): Child {
  const world = getAppWorld();
  const { showGraph } = getNavigation();
  const { fit } = graphActions(getDevtools());
  const traits = followTraits(world);
  const getRelations = derive(() => [traits()], resolveRelations);

  // With none of the names picked all relations show.
  const names = createKeptState<ReadonlySet<string>>('names', new Set());
  /** The entities that were singled out from their groups. */
  const picked = createKeptState<readonly Entity[]>('picked', []);
  const treeId = createKeptState<number | null>('tree', null);
  // Exclusive relations form strict trees, so one of those is the natural default.
  const getTreeRelation = () =>
    getRelations().find(({ trait }) => trait.id === treeId()) ??
    getRelations().find(({ exclusive }) => exclusive) ??
    getRelations()[0];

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
          tooltip: 'Tree',
          onclick: () => showGraph(false),
        },
        TreeIcon()
      ),
      Spacer(),
      when(
        isGraph,
        () => [
          when(
            () => picked().some((entity) => world.has(entity)),
            () =>
              Button(
                { icon: true, tooltip: 'Regroup entities', onclick: () => picked.set([]) },
                GroupIcon()
              )
          ),
          Button({ icon: true, tooltip: 'Fit to view', onclick: () => fit() }, FitIcon()),
          RelationFilter(getRelations, names),
          SplitToggle(),
        ],
        () =>
          when(
            () => getRelations().length > 0,
            () =>
              Select({
                options: () =>
                  getRelations().map(({ trait, name, exclusive }) => ({
                    value: String(trait.id),
                    name: exclusive ? name : `${name} (multi)`,
                  })),
                picked: () => String(getTreeRelation().trait.id),
                onPick: (id) => treeId.set(Number(id)),
              })
          )
      )
    ),
    PageView(
      when(
        isGraph,
        () => RelationGraph({ relations: getRelations, names, picked }),
        () =>
          ScrollArea({ keptAs: 'scroll' }, () =>
            when(
              () => getTreeRelation()?.trait.id,
              () => RelationTree(getTreeRelation()),
              () => Empty('No relations')
            )
          )
      )
    ),
  ];
}

/** Narrows the graph to some of the relations, by name. */
function RelationFilter(relations: () => RelationRecord[], names: State<ReadonlySet<string>>): Child {
  const getNames = derive(
    () => [relations()],
    (relations) => [...new Set(relations.map(({ name }) => name))].sort()
  );
  const toggle = (name: string) => {
    const next = new Set(names());
    if (!next.delete(name)) next.add(name);
    names.set(next);
  };

  return when(
    () => getNames().length > 1,
    () =>
      Filter(
        {
          tooltip: 'Filter relations',
          label: 'Relation',
          active: () => names().size > 0,
          onClear: () => names.set(new Set()),
        },
        () =>
          each(
            getNames,
            (name) => name,
            (name) =>
              Option(name, {
                picked: () => names().has(name),
                quiet: () => names().size > 0 && !names().has(name),
                onclick: () => toggle(name),
              })
          )
      )
  );
}
