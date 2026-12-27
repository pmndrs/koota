import { EntityIcon, WorldIcon } from '../ui/icons';
import styles from './entity-glyph.module.css';

/** The icon that stands for an entity everywhere in the devtools. */
export function EntityGlyph(isWorld: boolean): SVGElement {
  const Icon = isWorld ? WorldIcon : EntityIcon;
  return Icon({ class: styles.glyph });
}
