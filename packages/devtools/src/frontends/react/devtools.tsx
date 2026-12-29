import { useEffect, useRef } from 'react';
import type { createDevtools, DevtoolsProps } from '../html/create-devtools';

export type { DevtoolsProps };
export {
  IsDevtoolsHighlighting,
  IsDevtoolsHovered,
  IsDevtoolsHovering,
  IsDevtoolsInspecting,
  IsDevtoolsSelected,
  IsDevtoolsSelecting,
} from '../../tags/traits';

type Panel = ReturnType<typeof createDevtools>;

/** Panels whose component has just left. An edit to the app can put it back in the same moment. */
const left = new Set<Panel>();

/**
 * Mounts the devtools panel next to a React app. The panel is plain HTML outside of the app's tree,
 * and is loaded lazily to keep it out of the app's initial bundle. It follows the world prop, and
 * reads the other props once.
 */
export function Devtools(props: DevtoolsProps) {
  const propsRef = useRef(props);
  const panelRef = useRef<Panel | null>(null);

  useEffect(() => {
    propsRef.current = props;
  });
  useEffect(() => {
    panelRef.current?.update(props.world);
  }, [props.world]);

  useEffect(() => {
    let isMounted = true;

    const [panel] = left;
    if (panel) {
      left.delete(panel);
      panel.update(propsRef.current.world);
      panelRef.current = panel;
    } else {
      void import('../html/create-devtools').then(({ createDevtools }) => {
        if (!isMounted) return;
        const { world, ...options } = propsRef.current;
        panelRef.current = createDevtools(world, options);
      });
    }

    return () => {
      isMounted = false;
      const panel = panelRef.current;
      panelRef.current = null;
      if (panel === null) return;
      left.add(panel);
      setTimeout(() => {
        if (left.delete(panel)) panel.unmount();
      });
    };
  }, []);

  return null;
}
