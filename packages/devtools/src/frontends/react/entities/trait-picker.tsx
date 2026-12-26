import { $internal, type ConfigurableTrait, type Entity, type Trait } from '@koota/core';
import { useState } from 'react';
import { addTrait } from '../../../entities/edits';
import { parseKey } from '../../../entities/entity-data';
import {
  compareTraitNames,
  getTraitName,
  getTraitType,
  isTraitRequired,
  matchesTraitFilter,
} from '../../../traits/trait-info';
import { useWorldEntities, useWorldTraits } from '../use-app-data';
import { useAppWorld } from '../use-app-world';
import { Button } from '../ui/button';
import { AddIcon } from '../ui/icons';
import { Picker } from '../ui/picker';
import { Empty, Row, RowMeta, RowName } from '../ui/row';
import { ScrollArea } from '../ui/scroll-area';
import { TextInput } from '../ui/text-input';
import { Toolbar } from '../ui/toolbar';
import { TraitRow } from '../traits/trait-row';
import { TraitTypeBadge } from '../traits/trait-type-badge';
import { EntityPicker } from './entity-picker';

/** The button that adds a trait to an entity, with the picker it opens. */
export function AddTrait({ entity }: { entity: Entity }) {
  const world = useAppWorld();
  const [anchor, setAnchor] = useState<Element | null>(null);
  const close = () => setAnchor(null);

  const add = (config: ConfigurableTrait) => {
    addTrait(world, entity, config);
    close();
  };

  return (
    <>
      <Button
        icon
        tooltip="Add trait"
        aria-expanded={anchor !== null}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        <AddIcon />
      </Button>
      {anchor && <TraitPicker anchor={anchor} entity={entity} onSelect={add} onClose={close} />}
    </>
  );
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
function TraitPicker({ anchor, entity, onSelect, onClose }: TraitPickerProps) {
  const world = useAppWorld();
  const traits = useWorldTraits(world);
  const entities = useWorldEntities(world);
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<Trait | null>(null);

  if (picked) {
    const { relation, identifier } = picked[$internal];
    const onBack = () => setPicked(null);
    const step = { anchor, title: getTraitName(picked), onBack, onClose };
    if (relation) {
      return (
        <EntityPicker
          {...step}
          entities={entities}
          onSelect={(target) => onSelect(relation(target))}
        />
      );
    }
    return (
      <KeyPicker {...step} onSelect={(key) => onSelect(identifier!(parseKey(world, picked, key)))} />
    );
  }

  const matches = traits.filter((trait) => matchesTraitFilter(trait, text)).sort(compareTraitNames);

  return (
    <Picker anchor={anchor} onClose={onClose}>
      <Toolbar>
        <TextInput value={text} onChange={setText} placeholder="Search traits" />
      </Toolbar>
      <ScrollArea>
        {matches.length === 0 && <Empty>No traits</Empty>}
        {matches.map((trait) => {
          const type = getTraitType(trait);
          const isRequired = isTraitRequired(trait);
          const needs =
            type === 'rel' ? 'target' : type === 'id' ? 'key' : isRequired ? 'value' : undefined;
          // One entity can have many targets and take another key. Other traits it has only once,
          // and there is nowhere to type the value that a required one needs.
          const isDone = needs === undefined && world.has(entity) && world.has(entity, trait);

          return (
            <TraitRow
              key={trait.id}
              trait={trait}
              disabled={isDone || isRequired}
              // Traits are callable, and state setters call the functions they are given.
              onSelect={() => (needs ? setPicked(() => trait) : onSelect(trait as ConfigurableTrait))}
            >
              {needs && <RowMeta>needs a {needs}</RowMeta>}
            </TraitRow>
          );
        })}
      </ScrollArea>
    </Picker>
  );
}

interface KeyPickerProps {
  anchor: Element;
  title: string;
  onSelect: (key: string) => void;
  onBack: () => void;
  onClose: () => void;
}

function KeyPicker({ onSelect, ...step }: KeyPickerProps) {
  const [key, setKey] = useState('');

  return (
    <Picker {...step}>
      <Toolbar>
        <TextInput value={key} onChange={setKey} placeholder="Key" />
      </Toolbar>
      {key !== '' && (
        <ScrollArea>
          <Row onClick={() => onSelect(key)}>
            <TraitTypeBadge type="id" />
            <RowName>{key}</RowName>
          </Row>
        </ScrollArea>
      )}
    </Picker>
  );
}
