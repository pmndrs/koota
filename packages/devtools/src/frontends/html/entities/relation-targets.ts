import { $internal, type Entity, type Relation } from '@koota/core';
import { isKeyTakenUnder, removeTarget, replaceTarget } from '../../../entities/edits';
import { getTraitName } from '../../../traits/trait-info';
import { followEntities } from '../app-data';
import { getAppWorld } from '../app-world';
import { Button } from '../ui/button';
import { DestroyIcon, ReplaceIcon } from '../ui/icons';
import { createState, derive } from '../ui/refresh';
import { type Child, when } from '../ui/view';
import { EntityList } from './entity-list';
import { EntityPicker } from './entity-picker';

interface RelationTargetsProps {
  entity: Entity;
  relation: Relation;
  targets: () => readonly Entity[];
  /** The relation has gone with the last of its targets. */
  onRemove: () => void;
}

/** The targets of a relation on an entity, each of which can be removed or replaced. */
export function RelationTargets(props: RelationTargetsProps): Child {
  const { entity, relation, targets, onRemove } = props;
  const world = getAppWorld();

  return EntityList({
    entities: targets,
    isField: true,
    actions: (target) => [
      Button(
        {
          icon: true,
          danger: true,
          tooltip: 'Remove target',
          onclick: () => {
            removeTarget(world, entity, relation, target);
            if (!world.has(entity) || !world.has(entity, relation('*'))) onRemove();
          },
        },
        DestroyIcon()
      ),
      ReplaceTarget(props, target),
    ],
  });
}

/** The button that puts another entity in the place of a target, with the picker it opens. */
function ReplaceTarget({ entity, relation, targets }: RelationTargetsProps, target: Entity): Child {
  const world = getAppWorld();
  const anchor = createState<Element | null>(null);
  const isOpen = () => anchor() !== null;
  const onClose = () => anchor.set(null);

  return [
    Button(
      {
        icon: true,
        tooltip: 'Replace target',
        'aria-expanded': isOpen,
        onclick: (e) => anchor.set(isOpen() ? null : e.currentTarget),
      },
      ReplaceIcon()
    ),
    when(anchor, (anchor) => {
      const entities = followEntities(world);
      const getChoices = derive(
        () => [entities(), targets()],
        (entities, targets) => {
          const taken = new Set(targets);
          return entities.filter(
            (next) => !taken.has(next) && !isKeyTakenUnder(world, entity, relation, next)
          );
        }
      );
      return EntityPicker({
        anchor,
        title: getTraitName(relation[$internal].trait),
        entities: getChoices,
        onSelect: (next) => {
          replaceTarget(world, entity, relation, target, next);
          onClose();
        },
        onClose,
      });
    }),
  ];
}
