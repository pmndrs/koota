import type { Tab } from '../../navigation/traits';
import type { Editor } from '../../source/editors';

/** Keeps values for a later page. A browser can refuse to, and then there are none. */
function createKept<T extends object>(name: string, getStorage: () => Storage) {
  const key = `koota-devtools:${name}`;
  const read = (): Partial<T> => {
    try {
      return JSON.parse(getStorage().getItem(key) ?? '{}');
    } catch {
      return {};
    }
  };
  const keep = (part: Partial<T>) => {
    try {
      getStorage().setItem(key, JSON.stringify({ ...read(), ...part }));
    } catch {}
  };
  return { read, keep };
}

/** How the panel is, for a reload of the page. A new visit starts afresh. */
export const keptPanel = createKept<{
  position: { x: number; y: number };
  isOpen: boolean;
  tab: Tab;
}>('panel', () => sessionStorage);

/** What was picked in the settings, for every visit. */
export const keptSettings = createKept<{
  editor: Editor;
  scale: number;
  size: { width: number; height: number };
  divider: { list: number | null; graph: number | null };
  recordsSystems: boolean;
  splitsGraphs: boolean;
}>('settings', () => localStorage);
