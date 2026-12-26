import { type Tab, tabs } from '../../navigation/traits';

/** What a reload of the page brings back. */
interface KeptPanel {
  position?: { x: number; y: number };
  isOpen?: boolean;
  tab?: Tab;
}

/** How the panel was before the page was reloaded. A browser can refuse to keep anything. */
export function readKeptPanel(): KeptPanel {
  try {
    const kept: KeptPanel = JSON.parse(sessionStorage.getItem('koota-devtools:panel') ?? '{}');
    if (kept.tab && !Object.hasOwn(tabs, kept.tab)) delete kept.tab;
    return kept;
  } catch {
    return {};
  }
}

export function keepPanel(part: KeptPanel) {
  try {
    const kept = JSON.stringify({ ...readKeptPanel(), ...part });
    sessionStorage.setItem('koota-devtools:panel', kept);
  } catch {}
}
