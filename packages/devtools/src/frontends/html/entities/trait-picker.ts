import { $internal, type ConfigurableTrait, type Entity, type Trait } from '@koota/core';
import { addTrait, isKeyTaken, isOutOfReach } from '../../../entities/edits';
import { parseKey } from '../../../entities/entity-data';
import {
  compareTraitNames,
  getTraitName,
  getTraitType,
  isTraitRequired,
  matchesTraitFilter,
} from '../../../traits/trait-info';
import { followEntities, followTraits } from '../app-data';
import { getAppWorld } from '../app-world';
import { TraitRow } from '../traits/trait-row';
import { TraitTypeBadge } from '../traits/trait-type-badge';
import { Button } from '../ui/button';
import { AddIcon } from '../ui/icons';
import { Picker } from '../ui/picker';
import { createState, once } from '../ui/refresh';
import { Empty, Row, RowMeta, RowName } from '../ui/row';
import { ScrollArea } from '../ui/scroll-area';
import { TextInput } from '../ui/text-input';
import { Toolbar } from '../ui/toolbar';
import { type Child, each, when } from '../ui/view';
import { EntityPicker } from './entity-picker';

/** The button that adds a trait to an entity, with the picker it opens. */
export function AddTrait(entity: Entity): Child {
  const world = getAppWorld();
  const anchor = createState<Element | null>(null);
  const isOpen = () => anchor() !== null;
  const onClose = () => anchor.set(null);
  const onSelect = (config: ConfigurableTrait) => {
    addTrait(world, entity, config);
    onClose();
  };

  return [
    Button(
      {
        icon: true,
        tooltip: 'Add trait',
        'aria-expanded': isOpen,
        onclick: (e) => anchor.set(isOpen() ? null : e.currentTarget),
      },
      AddIcon()
    ),
    when(anchor, (anchor) => TraitPicker({ anchor, entity, onSelect, onClose })),
  ];
}

interface TraitPickerProps {
  anchor: Element;
  entity: Entity;
  onSelect: (config: ConfigurableTrait) => void;
  onClose: () => void;
}

/**
 * Picking a plain trait finishes in one step. A relation takes a second one to pick its target and
 * an identifier to type its key.
 */
function TraitPicker({ anchor, entity, onSelect, onClose }: TraitPickerProps): Child {
  const world = getAppWorld();
  const picked = createState<Trait | null>(null);
  const onBack = () => picked.set(null);

  return when(
    picked,
    (trait) => {
      const { relation, identifier } = trait[$internal];
      const step = { anchor, title: getTraitName(trait), onBack, onClose };
      if (!relation) {
        const parse = (text: string) => parseKey(world, trait, text);
        return KeyPicker(
          step,
          (text) => isKeyTaken(world, entity, trait, parse(text)),
          (text) => onSelect(identifier!(parse(text)))
        );
      }
      return EntityPicker({
        ...step,
        entities: followEntities(world),
        onSelect: (target) => onSelect(relation(target)),
      });
    },
    () => {
      const text = createState('');
      const traits = followTraits(world);
      const getMatches = once(() =>
        traits()
          .filter((trait) => matchesTraitFilter(trait, text()))
          .sort(compareTraitNames)
      );
      return Picker(
        { anchor, onClose },
        Toolbar(TextInput({ text, placeholder: 'Search traits' })),
        ScrollArea({}, () => [
          when(
            () => getMatches().length === 0,
            () => Empty('No traits')
          ),
          each(
            getMatches,
            (trait) => trait,
            (trait) => TraitChoice(trait, entity, picked.set, onSelect)
          ),
        ])
      );
    }
  );
}

/** A trait to add. One that cannot be added as it is asks for the rest first. */
function TraitChoice(
  trait: Trait,
  entity: Entity,
  onPick: (trait: Trait) => void,
  onSelect: (config: ConfigurableTrait) => void
): HTMLElement {
  const world = getAppWorld();
  const type = getTraitType(trait);
  const isRequired = isTraitRequired(trait);
  const needs = type === 'rel' ? 'target' : type === 'id' ? 'key' : isRequired ? 'value' : undefined;

  return TraitRow(
    {
      trait,
      // One entity can have many targets and take another key. Other traits it has only once, and
      // there is nowhere to type the value that a required one needs.
      disabled: () =>
        isRequired ||
        isOutOfReach(world, entity, trait) ||
        (needs === undefined && world.has(entity) && world.has(entity, trait)),
      onSelect: () => (needs ? onPick(trait) : onSelect(trait as ConfigurableTrait)),
    },
    needs && RowMeta(`needs a ${needs}`)
  );
}

interface KeyPickerProps {
  anchor: Element;
  title: string;
  onBack: () => void;
  onClose: () => void;
}

function KeyPicker(
  step: KeyPickerProps,
  isTaken: (key: string) => boolean,
  onSelect: (key: string) => void
): undefined {
  const text = createState('');
  const disabled = () => isTaken(text());
  return Picker(
    step,
    Toolbar(TextInput({ text, placeholder: 'Key' })),
    when(
      () => text() !== '',
      () =>
        ScrollArea({}, () =>
          Row(
            { onclick: () => onSelect(text()), disabled },
            TraitTypeBadge('id'),
            RowName(text),
            when(disabled, () => RowMeta('taken'))
          )
        )
    )
  );
}
