import { EntityIcon, WorldIcon } from '../ui/icons';
import styles from './entity-glyph.module.css';

interface EntityGlyphProps {
  /** Is grey like the name of a field. */
  quiet?: boolean;
}

/** The icon that stands for an entity everywhere in the devtools. */
export function EntityGlyph(isWorld: boolean, { quiet }: EntityGlyphProps = {}): SVGElement {
  const Icon = isWorld ? WorldIcon : EntityIcon;
  return Icon({ class: quiet ? styles.quiet : styles.glyph });
}
