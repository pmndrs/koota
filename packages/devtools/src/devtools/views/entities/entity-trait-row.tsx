import { type Entity, IsExcluded, type Trait } from '@koota/core';
import { formatSourceTitle } from '../../model/debug-source';
import { readLinkedEntities, readTerm, removeTrait } from '../../model/entity-data';
import { getWorldEntity } from '../../model/entity-info';
import {
  getTraitName,
  getTraitSource,
  getTraitStorage,
  getTraitType,
  hasInspectableData,
} from '../../model/trait-info';
import { useSend } from '../../state/use-nav';
import { useWorld } from '../../state/use-world';
import { Button } from '../../ui/button';
import { Fold } from '../../ui/fold';
import { RowActions, RowMeta, RowName } from '../../ui/row';
import { TraitTypeBadge } from '../traits/trait-type-badge';
import { EntityList } from './entity-list';
import { TraitValue } from './trait-value';

interface EntityTraitRowProps {
  entity: Entity;
  trait: Trait;
}

/**
 * One trait on an entity. Data opens to its values, and a relation or an ordered view to its
 * entities. Identifiers and machines have a single term to show, so it sits on the row.
 */
export function EntityTraitRow({ entity, trait }: EntityTraitRowProps) {
  const world = useWorld();
  const send = useSend();
  const linked = readLinkedEntities(world, entity, trait);
  const term = readTerm(world, entity, trait);
  const source = getTraitSource(trait);
  const hasData = hasInspectableData(trait);
  const isSparse = getTraitStorage(world, trait) !== 'table';
  // Koota keeps the world entity out of queries by this tag, so it is not the app's to remove.
  const canRemove = trait !== IsExcluded || entity !== getWorldEntity(world);

  return (
    <Fold
      canOpen={hasData || linked.length > 0}
      title={source && formatSourceTitle(source)}
      row={
        <>
          <TraitTypeBadge type={getTraitType(trait)} />
          <RowName>{getTraitName(trait)}</RowName>
          {linked.length > 0 && <RowMeta>{linked.length}</RowMeta>}
          {term !== undefined && <RowMeta>{term}</RowMeta>}
          {isSparse && <RowMeta>sparse</RowMeta>}
          <RowActions>
            {canRemove && (
              <Button
                icon
                danger
                tooltip="Remove trait"
                onClick={() => removeTrait(world, entity, trait)}
              >
                ×
              </Button>
            )}
            <Button
              icon
              tooltip="View trait details"
              onClick={() => send({ type: 'open-trait', trait })}
            >
              ⓘ
            </Button>
          </RowActions>
        </>
      }
    >
      {hasData ? <TraitValue entity={entity} trait={trait} /> : <EntityList entities={linked} />}
    </Fold>
  );
}
