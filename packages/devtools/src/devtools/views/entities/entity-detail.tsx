import type { Entity } from '@koota/core';
import { getArchetypeName } from '../../model/archetype-groups';
import { getEntityArchetype } from '../../model/archetypes';
import { getEntityInfo } from '../../model/entity-info';
import { useSend } from '../../state/use-nav';
import { useWorld } from '../../state/use-world';
import { Button } from '../../ui/button';
import { DestroyIcon } from '../../ui/icons';
import { Link } from '../../ui/link';
import { Fact, PageActions, PageFacts, PageHeader, PageTitle } from '../../ui/page';
import { EntityGlyph } from './entity-glyph';
import { EntityTraits } from './entity-traits';
import { AddTrait } from './trait-picker';

export function EntityDetail({ entity }: { entity: Entity }) {
  const world = useWorld();
  const send = useSend();
  const info = getEntityInfo(world, entity);

  const destroy = () => {
    if (world.has(entity)) world.destroy(entity);
    send({ type: 'entity-destroyed', entity });
  };

  const archetype = world.has(entity) ? getEntityArchetype(world, entity) : null;
  const name = archetype && getArchetypeName(world, archetype);

  return (
    <>
      <PageHeader>
        <EntityGlyph isWorld={info.isWorld} />
        <PageTitle>{info.label}</PageTitle>
        <PageActions>
          <Button icon danger tooltip="Destroy entity" onClick={destroy}>
            <DestroyIcon />
          </Button>
          <AddTrait entity={entity} />
        </PageActions>
      </PageHeader>
      <PageFacts>
        <Fact label="id" title={`Handle ${entity} in world ${info.worldId}`}>
          {info.id}
        </Fact>
        <Fact label="gen">{info.generation}</Fact>
        {archetype && name && (
          <Fact label="archetype" title={name.title}>
            <Link onClick={() => send({ type: 'open-archetype', archetype })}>{name.label}</Link>
          </Fact>
        )}
      </PageFacts>
      <EntityTraits entity={entity} label="Traits" />
    </>
  );
}
