import { EntityIcon, WorldIcon } from '../../ui/icons';
import styles from './entity-glyph.module.css';

/** The icon that stands for an entity everywhere in the devtools. */
export function EntityGlyph({ isWorld }: { isWorld: boolean }) {
  const Icon = isWorld ? WorldIcon : EntityIcon;
  return <Icon className={styles.glyph} />;
}
