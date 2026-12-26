import { useActions } from '@koota/react';
import { getEntityInfo } from '../../../entities/entity-info';
import type { Hook } from '../../../hooks/hooks';
import { navigationActions } from '../../../navigation/actions';
import { EntityGlyph } from '../entities/entity-glyph';
import { EntityList } from '../entities/entity-list';
import { Fold } from '../ui/fold';
import { formatCount } from '../ui/format-count';
import { Info, InfoText } from '../ui/info';
import { Section } from '../ui/page';
import { Row, RowIcon, RowMeta, RowName, RowValue } from '../ui/row';
import { useAppWorld } from '../use-app-world';

export function HookInfo() {
  return (
    <Info label="About hooks">
      <InfoText>
        A hook is a callback that Koota runs on an event, for every entity or for one. Hooks of React
        and Svelte use these, so useTrait adds an onRemove and an onChange. A trait with hooks is
        slower to spawn, destroy, add and remove.
      </InfoText>
    </Info>
  );
}

export function countHooks(hooks: Hook[]): number {
  return hooks.reduce((sum, { count }) => sum + count, 0);
}

/** A hook and who it follows. The count is only there when several follow the same. */
function HookRow({ name, count, entities }: Hook) {
  const world = useAppWorld();
  const { openEntity } = useActions(navigationActions);
  const hook = (
    <>
      <RowName>{name}</RowName>
      {count > (entities?.length ?? 1) && <RowMeta>{count}</RowMeta>}
    </>
  );

  if (entities === undefined) {
    return (
      <Row>
        <RowIcon />
        {hook}
        <RowValue>every entity</RowValue>
      </Row>
    );
  }
  if (entities.length === 1) {
    const { label, isWorld } = getEntityInfo(world, entities[0]);
    return (
      <Row onClick={() => openEntity(entities[0])}>
        <RowIcon />
        {hook}
        <RowValue icon={<EntityGlyph isWorld={isWorld} />}>{label}</RowValue>
      </Row>
    );
  }
  return (
    <Fold
      keptAs={`hook:${name}`}
      row={
        <>
          {hook}
          <RowValue>{formatCount(entities.length)} entities</RowValue>
        </>
      }
    >
      <EntityList entities={entities} />
    </Fold>
  );
}

/** The hooks on what a page is about. It is left out while there are none. */
export function HookSection({ hooks }: { hooks: Hook[] }) {
  if (hooks.length === 0) return null;

  return (
    <Section label="Hooks" meta={countHooks(hooks)} info={<HookInfo />}>
      {hooks.map((hook) => (
        <HookRow key={`${hook.name} ${hook.entities !== undefined}`} {...hook} />
      ))}
    </Section>
  );
}
