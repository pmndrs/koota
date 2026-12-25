import { type Entity, IsExcluded, type Trait } from '@koota/core';
import { useActions } from '@koota/react';
import { formatSourceTitle } from '../../../traits/trait-source';
import { removeTrait } from '../../../entities/edits';
import { readLinkedEntities, readTerm } from '../../../entities/entity-data';
import { getWorldEntity } from '../../../worlds/world-info';
import {
  getTraitName,
  getTraitSource,
  getTraitStorage,
  getTraitType,
  hasInspectableData,
} from '../../../traits/trait-info';
import { navigationActions } from '../../../navigation/actions';
import { useAppWorld } from '../use-app-world';
import { Button } from '../ui/button';
import { Fold } from '../ui/fold';
import { DestroyIcon, OpenIcon } from '../ui/icons';
import { RowActions, RowMeta, RowName } from '../ui/row';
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
  const world = useAppWorld();
  const { openTrait } = useActions(navigationActions);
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
                <DestroyIcon />
              </Button>
            )}
            <Button icon tooltip="Open trait" onClick={() => openTrait(trait)}>
              <OpenIcon />
            </Button>
          </RowActions>
        </>
      }
    >
      {hasData ? <TraitValue entity={entity} trait={trait} /> : <EntityList entities={linked} />}
    </Fold>
  );
}
