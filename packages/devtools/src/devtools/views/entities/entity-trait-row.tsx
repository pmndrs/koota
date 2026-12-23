import type { Entity, Trait } from '@koota/core';
import { useState } from 'react';
import { formatSourceTitle } from '../../model/debug-source';
import { readLinkedEntities, readTerm, removeTrait } from '../../model/entity-data';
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
import { Chevron } from '../../ui/icons';
import { Row, RowActions, RowChildren, RowMeta, RowName } from '../../ui/row';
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
  const [isOpen, setIsOpen] = useState(false);
  const linked = readLinkedEntities(world, entity, trait);
  const term = readTerm(world, entity, trait);
  const source = getTraitSource(trait);
  const hasData = hasInspectableData(trait);
  const isSparse = getTraitStorage(world, trait) !== 'table';
  const canOpen = hasData || linked.length > 0;

  return (
    <>
      <Row
        flat
        onClick={canOpen ? () => setIsOpen(!isOpen) : undefined}
        title={source && formatSourceTitle(source)}
      >
        <TraitTypeBadge type={getTraitType(trait)} />
        <RowName>{getTraitName(trait)}</RowName>
        {canOpen && <Chevron open={isOpen} />}
        {linked.length > 0 && <RowMeta>{linked.length}</RowMeta>}
        {term !== undefined && <RowMeta>{term}</RowMeta>}
        {isSparse && <RowMeta>sparse</RowMeta>}
        <RowActions>
          <Button icon danger title="Remove trait" onClick={() => removeTrait(world, entity, trait)}>
            ×
          </Button>
          <Button icon title="View trait details" onClick={() => send({ type: 'open-trait', trait })}>
            ⓘ
          </Button>
        </RowActions>
      </Row>

      {isOpen && canOpen && (
        <RowChildren>
          {hasData ? <TraitValue entity={entity} trait={trait} /> : <EntityList entities={linked} />}
        </RowChildren>
      )}
    </>
  );
}
