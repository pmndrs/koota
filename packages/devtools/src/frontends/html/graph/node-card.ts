import { IsHovered, IsPointed } from '../../../graph/traits';
import { Circle } from '../../webgpu/traits';
import { getDevtools } from '../panel';
import { h } from '../ui/element';
import { type Child, when } from '../ui/view';
import styles from './graph-view.module.css';

/** Tells of the node that is hovered. */
export function NodeCard(): Child {
  const world = getDevtools();
  const getNode = () => world.queryFirst(IsHovered) ?? world.queryFirst(IsPointed);
  const getCircle = () => {
    const node = getNode();
    return node && world.get(node, Circle);
  };

  return when(
    () => getCircle() !== undefined,
    () =>
      h(
        'div',
        { class: styles.card },
        h('div', { class: styles.title }, () => getCircle()!.title),
        h('div', { class: styles.detail }, () => getCircle()!.detail)
      )
  );
}
