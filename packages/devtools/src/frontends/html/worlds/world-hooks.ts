import type { Hooked } from '../../../hooks/hooks';
import { followHooked } from '../app-data';
import { getAppWorld } from '../app-world';
import { EntityGlyph } from '../entities/entity-glyph';
import { countHooks, HookInfo } from '../hooks/hook-section';
import { QueryRow } from '../queries/query-row';
import { TraitRow } from '../traits/trait-row';
import { Section } from '../ui/page';
import { Row, RowIcon, RowMeta, RowName } from '../ui/row';
import type { Child } from '../ui/view';
import { VirtualList } from '../ui/virtual-list';

function HookedRow({ trait, query }: Hooked, hooked: () => Hooked): HTMLElement {
  const getNames = () => [...new Set(hooked().hooks.map(({ name }) => name))].join(' ');
  const detail = RowMeta(getNames, { yields: true });

  if (trait) return TraitRow({ trait }, detail);
  if (query) return QueryRow({ query, amongTraits: true }, detail);
  return Row({}, RowIcon(EntityGlyph(true), { wide: true }), RowName('World'), detail);
}

/** Whatever has hooks. It is always there, since they come and go with the views of an app. */
export function WorldHooks(): Child {
  const hooked = followHooked(getAppWorld());

  return Section(
    {
      label: 'Hooks',
      meta: () => countHooks(hooked().flatMap(({ hooks }) => hooks)),
      info: HookInfo(),
      defaultOpen: false,
    },
    () =>
      VirtualList(
        {
          items: hooked,
          keyOf: ({ trait, query }) => trait ?? query ?? 'world',
          emptyMessage: 'No hooks',
        },
        HookedRow
      )
  );
}
