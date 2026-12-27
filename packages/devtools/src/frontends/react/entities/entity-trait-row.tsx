import { type Entity, type IdentifierKey, IsExcluded, type Trait } from '@koota/core';
import { useMemo, useState } from 'react';
import { formatSourceTitle } from '../../../source/source';
import { removeTrait, writeKey } from '../../../entities/edits';
import { readKey, readLinkedEntities, readTerm } from '../../../entities/entity-data';
import { getWorldEntity } from '../../../worlds/world-info';
import {
  getTraitName,
  getTraitSource,
  getTraitType,
  hasInspectableData,
} from '../../../traits/trait-info';
import { linkRevision } from '../../../changes/revision';
import { useWorldVersion } from '../use-app-data';
import { useNavigation } from '../use-navigation';
import { useAppWorld } from '../use-app-world';
import { Button } from '../ui/button';
import { Chip } from '../ui/chip';
import { Fold } from '../ui/fold';
import { DestroyIcon, OpenIcon } from '../ui/icons';
import { RowActions, RowMeta, RowName } from '../ui/row';
import { TraitTypeBadge } from '../traits/trait-type-badge';
import { EntityList } from './entity-list';
import { Field, FieldList } from './fields';
import { TraitValue } from './trait-value';

interface EntityTraitRowProps {
  entity: Entity;
  trait: Trait;
}

/**
 * One trait on an entity. Data opens to its values, and a relation or an ordered view to its
 * entities. Identifiers and machines have a single term to show, so it sits on the row. An
 * identifier also opens to its key, which is edited as a field.
 */
export function EntityTraitRow({ entity, trait }: EntityTraitRowProps) {
  const world = useAppWorld();
  const { openTrait } = useNavigation();
  const [, setEdits] = useState(0);
  useWorldVersion(
    world,
    useMemo(() => linkRevision(trait), [trait])
  );
  const linked = readLinkedEntities(world, entity, trait);
  const term = readTerm(world, entity, trait);
  const key = readKey(world, entity, trait);
  const source = getTraitSource(trait);
  const hasData = hasInspectableData(trait);
  // Koota keeps the world entity out of queries by this tag, so it is not the app's to remove.
  const canRemove = trait !== IsExcluded || entity !== getWorldEntity(world);

  return (
    <Fold
      keptAs={`trait:${trait.id}`}
      canOpen={hasData || linked.length > 0 || key !== undefined}
      title={source && formatSourceTitle(source)}
      row={
        <>
          <TraitTypeBadge type={getTraitType(trait)} />
          <RowName>{getTraitName(trait)}</RowName>
          {linked.length > 0 && <Chip>{linked.length}</Chip>}
          {term !== undefined && <RowMeta>{term}</RowMeta>}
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
      {hasData ? (
        <TraitValue entity={entity} trait={trait} />
      ) : key !== undefined ? (
        <FieldList>
          <Field
            name="key"
            data={key}
            editable
            onEdit={(_, next) => {
              writeKey(world, entity, trait, next as IdentifierKey);
              setEdits((prev) => prev + 1);
            }}
          />
        </FieldList>
      ) : (
        <EntityList entities={linked} />
      )}
    </Fold>
  );
}
