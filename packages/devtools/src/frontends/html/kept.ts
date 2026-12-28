import { type Tab, tabs } from '../../navigation/traits';
import { type Editor, isEditor } from '../../source/editors';

type Checks<T> = { [K in keyof T]: (value: any) => boolean };

/**
 * Keeps values for a later page. A browser can refuse to, and then there are none. What another
 * version has kept may make no sense to this one, so each value is checked.
 */
function createKept<T extends object>(name: string, getStorage: () => Storage, checks: Checks<T>) {
  const key = `koota-devtools:${name}`;
  const read = (): Partial<T> => {
    try {
      const kept = Object.entries(JSON.parse(getStorage().getItem(key) ?? '{}') ?? {});
      return Object.fromEntries(
        kept.filter(([name, value]) => name in checks && checks[name as keyof T](value))
      ) as Partial<T>;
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

const isBoolean = (value: unknown) => typeof value === 'boolean';
const isWidth = (value: unknown) => value === null || Number.isFinite(value);

/** How the panel is, for a reload of the page. A new visit starts afresh. */
export const keptPanel = createKept<{
  position: { x: number; y: number };
  isOpen: boolean;
  tab: Tab;
}>('panel', () => sessionStorage, {
  position: (value) => Number.isFinite(value?.x) && Number.isFinite(value?.y),
  isOpen: isBoolean,
  tab: (value) => Object.hasOwn(tabs, value),
});

/** What was picked in the settings, for every visit. */
export const keptSettings = createKept<{
  editor: Editor;
  scale: number;
  size: { width: number; height: number };
  divider: { list: number | null; graph: number | null };
  recordsSystems: boolean;
  splitsGraphs: boolean;
}>('settings', () => localStorage, {
  editor: isEditor,
  scale: (value) => Number.isFinite(value) && value > 0,
  size: (value) => Number.isFinite(value?.width) && Number.isFinite(value?.height),
  divider: (value) => isWidth(value?.list) && isWidth(value?.graph),
  recordsSystems: isBoolean,
  splitsGraphs: isBoolean,
});
