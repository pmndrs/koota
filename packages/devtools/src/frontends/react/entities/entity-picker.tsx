import type { Entity } from '@koota/core';
import { type ReactNode, useState } from 'react';
import { searchEntities } from '../../../entities/entity-info';
import { useAppWorld } from '../use-app-world';
import { Button } from '../ui/button';
import { CutText } from '../ui/cut-text';
import { ClearIcon } from '../ui/icons';
import { PageActions, PageBody, PageHeader } from '../ui/page';
import { Aside, useIsSplit } from '../ui/pane';
import { Picker } from '../ui/picker';
import { ScrollArea } from '../ui/scroll-area';
import { TextInput } from '../ui/text-input';
import { Toolbar } from '../ui/toolbar';
import { EntityList } from './entity-list';

interface EntityPickerProps {
  anchor: Element;
  title: string;
  /** Icons at the right edge of the title. */
  actions?: ReactNode;
  entities: Entity[];
  onSelect: (entity: Entity) => void;
  onBack?: () => void;
  onClose: () => void;
  /** For what a drawing leads to, which is beside the drawing when there is room. */
  isAside?: boolean;
}

/** Picks one of many entities. */
export function EntityPicker({ entities, onSelect, isAside, ...picker }: EntityPickerProps) {
  const world = useAppWorld();
  const isSplit = useIsSplit();
  const [text, setText] = useState('');

  const search = (
    <Toolbar>
      <TextInput value={text} onChange={setText} placeholder="Search entities" />
    </Toolbar>
  );
  const list = <EntityList entities={searchEntities(world, entities, text)} onSelect={onSelect} />;

  if (isAside && isSplit) {
    return (
      <Aside>
        <PageHeader>
          <CutText>{picker.title}</CutText>
          <PageActions>
            {picker.actions}
            <Button icon tooltip="Close" onClick={picker.onClose}>
              <ClearIcon />
            </Button>
          </PageActions>
        </PageHeader>
        {search}
        <PageBody keptAs="aside">{list}</PageBody>
      </Aside>
    );
  }
  return (
    <Picker {...picker} isCentered={isAside}>
      {search}
      <ScrollArea>{list}</ScrollArea>
    </Picker>
  );
}
