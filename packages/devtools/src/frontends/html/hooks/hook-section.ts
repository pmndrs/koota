import { getEntityInfo } from '../../../entities/entity-info';
import type { Hook } from '../../../hooks/hooks';
import { getAppWorld } from '../app-world';
import { EntityGlyph } from '../entities/entity-glyph';
import { EntityList } from '../entities/entity-list';
import { getNavigation } from '../navigation';
import { Fold } from '../ui/fold';
import { formatCount } from '../ui/format-count';
import { Info, InfoText } from '../ui/info';
import { Section } from '../ui/page';
import { Row, RowIcon, RowMeta, RowName, RowValue } from '../ui/row';
import { type Child, each, when } from '../ui/view';

export function HookInfo(): Child {
  return Info('About hooks', () =>
    InfoText(
      'A hook is a callback that Koota runs on an event, for every entity or for one. Hooks of React ',
      'and Svelte use these, so useTrait adds an onRemove and an onChange. A trait with hooks is ',
      'slower to spawn, destroy, add and remove.'
    )
  );
}

export function countHooks(hooks: Hook[]): number {
  return hooks.reduce((sum, { count }) => sum + count, 0);
}

/** Whether a hook is on every entity, on one or on several, which are shown in other ways. */
function getReach({ entities }: Hook): 'every' | 'one' | 'some' {
  if (entities === undefined) return 'every';
  return entities.length === 1 ? 'one' : 'some';
}

/** A hook and who it follows. The count is only there when several follow the same. */
function HookRow(first: Hook, hook: () => Hook): Child {
  const world = getAppWorld();
  const { openEntity } = getNavigation();
  const name = [
    RowName(first.name),
    when(
      () => hook().count > (hook().entities?.length ?? 1),
      () => RowMeta(() => hook().count)
    ),
  ];

  if (getReach(first) === 'every') return Row({}, RowIcon(), name, RowValue('every entity'));
  const getEntities = () => hook().entities ?? [];
  if (getReach(first) === 'some') {
    return Fold(
      {
        keptAs: `hook:${first.name}`,
        row: [name, RowValue(() => `${formatCount(getEntities().length)} entities`)],
      },
      () => EntityList({ entities: getEntities })
    );
  }

  const [entity] = first.entities!;
  const { isWorld } = getEntityInfo(world, entity);
  return Row(
    { onclick: () => openEntity(entity) },
    RowIcon(),
    name,
    RowValue(() => getEntityInfo(world, entity).label, { icon: EntityGlyph(isWorld) })
  );
}

/** The hooks on what a page is about. It is left out while there are none. */
export function HookSection(hooks: () => Hook[]): Child {
  return when(
    () => hooks().length > 0,
    () =>
      Section({ label: 'Hooks', meta: () => countHooks(hooks()), info: HookInfo() }, () =>
        each(
          hooks,
          (hook) => `${hook.name} ${getReach(hook) === 'one' ? hook.entities![0] : getReach(hook)}`,
          HookRow
        )
      )
  );
}
