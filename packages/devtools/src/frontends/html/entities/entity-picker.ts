import type { Entity } from '@koota/core';
import { searchEntities } from '../../../entities/entity-info';
import { getAppWorld } from '../app-world';
import { Button } from '../ui/button';
import { CutText } from '../ui/cut-text';
import { ClearIcon } from '../ui/icons';
import { PageActions, PageBody, PageHeader } from '../ui/page';
import { Aside, getIsSplit } from '../ui/pane';
import { Picker } from '../ui/picker';
import { createState, derive } from '../ui/refresh';
import { ScrollArea } from '../ui/scroll-area';
import { TextInput } from '../ui/text-input';
import { Toolbar } from '../ui/toolbar';
import type { Child, Live } from '../ui/view';
import { EntityList } from './entity-list';

interface EntityPickerProps {
  anchor: Element;
  title: Live<string>;
  /** Icons at the right edge of the title. */
  actions?: Child;
  entities: () => Entity[];
  onSelect: (entity: Entity) => void;
  onBack?: () => void;
  onClose: () => void;
  /** For what a drawing leads to, which is beside the drawing when there is room. */
  isAside?: boolean;
}

/** Picks one of many entities. */
export function EntityPicker(props: EntityPickerProps): undefined {
  const { entities, onSelect, isAside, ...picker } = props;
  const world = getAppWorld();
  const text = createState('');
  const getMatches = derive(
    () => [entities(), text()],
    (entities, text) => searchEntities(world, entities, text)
  );
  const search = Toolbar(TextInput({ text, placeholder: 'Search entities' }));
  const list = () => EntityList({ entities: getMatches, onSelect });

  if (!isAside || !getIsSplit()) {
    return Picker({ ...picker, isCentered: isAside }, search, ScrollArea({}, list));
  }
  return Aside(() => [
    PageHeader(
      {},
      CutText(picker.title),
      PageActions(
        picker.actions,
        Button({ icon: true, tooltip: 'Close', onclick: picker.onClose }, ClearIcon())
      )
    ),
    search,
    PageBody({ keptAs: 'aside' }, list),
  ]);
}
