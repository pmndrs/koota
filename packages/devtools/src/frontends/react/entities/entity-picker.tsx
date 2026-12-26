import type { Entity } from '@koota/core';
import { type ReactNode, useState } from 'react';
import { searchEntities } from '../../../entities/entity-info';
import { useAppWorld } from '../use-app-world';
import { ScrollArea } from '../ui/scroll-area';
import { Sheet } from '../ui/sheet';
import { TextInput } from '../ui/text-input';
import { Toolbar } from '../ui/toolbar';
import { EntityList } from './entity-list';

interface EntityPickerProps {
  title: string;
  /** Icons at the right edge of the title. */
  actions?: ReactNode;
  entities: Entity[];
  onSelect: (entity: Entity) => void;
  onBack?: () => void;
  onClose: () => void;
}

/** A sheet to pick one of many entities. */
export function EntityPicker({ entities, onSelect, ...sheet }: EntityPickerProps) {
  const world = useAppWorld();
  const [text, setText] = useState('');

  return (
    <Sheet {...sheet}>
      <Toolbar>
        <TextInput value={text} onChange={setText} placeholder="Search entities" />
      </Toolbar>
      <ScrollArea>
        <EntityList entities={searchEntities(world, entities, text)} onSelect={onSelect} />
      </ScrollArea>
    </Sheet>
  );
}
