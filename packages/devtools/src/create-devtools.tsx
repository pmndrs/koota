import { createRoot } from 'react-dom/client';
import { Devtools, type DevtoolsProps } from './devtools/devtools';

export type CreateDevtoolsOptions = Omit<DevtoolsProps, 'world'>;

/** Mounts the panel for one world or for a list of them. */
export function createDevtools(world: DevtoolsProps['world'], options?: CreateDevtoolsOptions) {
  const container = document.createElement('div');
  document.body.appendChild(container);

  const root = createRoot(container);
  const update = (next: DevtoolsProps['world']) => {
    root.render(<Devtools {...options} world={next} />);
  };
  update(world);

  return {
    /** Changes the worlds the panel can inspect. */
    update,
    unmount: () => {
      root.unmount();
      container.remove();
    },
  };
}
