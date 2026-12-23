import type { Entity } from '@koota/core';
import { useState } from 'react';
import { getEntityInfo, matchesEntityFilter } from '../../model/entity-info';
import { useWorld } from '../../state/use-world';
import { ScrollArea } from '../../ui/scroll-area';
import { Sheet } from '../../ui/sheet';
import { TextInput } from '../../ui/text-input';
import { Toolbar } from '../../ui/toolbar';
import { EntityList } from './entity-list';

interface EntityPickerProps {
  title: string;
  entities: Entity[];
  onSelect: (entity: Entity) => void;
  onBack?: () => void;
  onClose: () => void;
}

/** A sheet to pick one of many entities. */
export function EntityPicker({ title, entities, onSelect, onBack, onClose }: EntityPickerProps) {
  const world = useWorld();
  const [text, setText] = useState('');
  const matches = entities.filter((entity) =>
    matchesEntityFilter(getEntityInfo(world, entity), text)
  );

  return (
    <Sheet title={title} onBack={onBack} onClose={onClose}>
      <Toolbar>
        <TextInput value={text} onChange={setText} placeholder="Search entities" />
      </Toolbar>
      <ScrollArea>
        <EntityList entities={matches} onSelect={onSelect} />
      </ScrollArea>
    </Sheet>
  );
}
