import type { World } from '@koota/core';
import { getPanel } from '../../panel/panel';
import { Scale } from '../../panel/traits';
import { OpensIn } from '../../source/traits';
import { RecordsSystems } from '../../systems/traits';
import { keptSettings } from './kept';

/**
 * Keeps each setting that changes from now on, so what an app starts with is not taken for a pick.
 * What is dragged changes with every move, so the drag keeps it at its end.
 */
export function keepSettings(world: World): (() => void)[] {
  const { keep } = keptSettings;
  const panel = getPanel(world);
  const keepEditor = () => keep({ editor: world.get(OpensIn)!.editor });
  return [
    world.onAdd(OpensIn, keepEditor),
    world.onChange(OpensIn, keepEditor),
    world.onChange(panel, Scale, () => keep({ scale: world.get(panel, Scale)!.value })),
    world.onAdd(RecordsSystems, () => keep({ recordsSystems: true })),
    world.onRemove(RecordsSystems, () => keep({ recordsSystems: false })),
  ];
}
