import { useQueryFirst, useTrait } from '@koota/react';
import { IsHovered, IsPointed } from '../../../graph/traits';
import { Circle } from '../../webgpu/traits';
import styles from './graph-view.module.css';

/** Tells of the node that is hovered. */
export function NodeCard() {
  const hovered = useQueryFirst(IsHovered);
  const pointed = useQueryFirst(IsPointed);
  const circle = useTrait(hovered ?? pointed, Circle);
  if (!circle) return null;
  return (
    <div className={styles.card}>
      <div className={styles.title}>{circle.title}</div>
      <div className={styles.detail}>{circle.detail}</div>
    </div>
  );
}
