import { createContext } from './view';

/** The element of the panel, for what can lie anywhere over it. */
export const PanelContext = createContext<HTMLElement | null>(null);
