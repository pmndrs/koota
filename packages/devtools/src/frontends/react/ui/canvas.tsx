import type { MouseEvent, ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './canvas.module.css';
import { cx } from './cx';
import { getScale } from './get-scale';
import { useTween } from './use-tween';

interface Size {
  width: number;
  height: number;
}

/** Where the drawing is on the canvas and how large. */
interface View {
  x: number;
  y: number;
  scale: number;
}

function lerpView(from: View, to: View, t: number): View {
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    scale: from.scale + (to.scale - from.scale) * t,
  };
}

function clampScale(scale: number, max: number) {
  return Math.max(0.25, Math.min(scale, max));
}

function fitView(drawing: Size, { width, height }: Size): View {
  if (drawing.width === 0 || drawing.height === 0) return { x: 0, y: 0, scale: 1 };
  const room = Math.min((width - 16) / drawing.width, (height - 16) / drawing.height);
  const scale = clampScale(room, 1.2);
  return {
    x: (width - drawing.width * scale) / 2,
    y: (height - drawing.height * scale) / 2,
    scale,
  };
}

interface CanvasProps {
  /** The size of what is drawn. Another object fits it into view, unless the user has moved it. */
  drawing: Size;
  /** Bump to fit it again, e.g. from a button. */
  fitSignal?: number;
  /** Shown in place of the drawing while there is none. */
  empty?: ReactNode;
  /** HTML that lies over the drawing and is not scaled with it. */
  overlay?: (view: View, size: Size) => ReactNode;
  /** The drawing, as SVG. */
  children: ReactNode;
}

/**
 * A drawing to move with a drag or two fingers, and to zoom with a pinch or with the wheel and the
 * control or command key. What a drag ends on is not clicked.
 */
export function Canvas({ drawing, fitSignal = 0, empty, overlay, children }: CanvasProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState<Size>({ width: 258, height: 240 });
  const isEmpty = Boolean(empty);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const update = () => {
      const { clientWidth: width, clientHeight: height } = el;
      if (width === 0 || height === 0) return;
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The view fits the drawing until the user takes control, then stays put across updates.
  const [autoFit, setAutoFit] = useState(true);
  const [target, setTarget] = useState(() => fitView(drawing, size));
  const immediateRef = useRef(false);
  const view = useTween(target, lerpView, immediateRef);
  const viewRef = useRef(view);
  viewRef.current = view;

  useEffect(() => {
    if (fitSignal > 0) setAutoFit(true);
  }, [fitSignal]);

  const fitSizeRef = useRef(size);
  useEffect(() => {
    if (!autoFit) return;
    // It keeps up with the panel while that is resized.
    immediateRef.current = fitSizeRef.current !== size;
    fitSizeRef.current = size;
    setTarget(fitView(drawing, size));
  }, [autoFit, drawing, size, fitSignal]);

  const moveView = useCallback((next: View) => {
    immediateRef.current = true;
    setAutoFit(false);
    setTarget(next);
  }, []);

  // Two fingers on a trackpad are a wheel in both directions. A pinch is a wheel with the control
  // key, except in Safari, which has events of its own for it. Native listeners can keep the page
  // from scrolling and zooming.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    const zoom = (to: number, { clientX, clientY }: Pick<WheelEvent, 'clientX' | 'clientY'>) => {
      const rect = svg.getBoundingClientRect();
      const panelScale = getScale(wrapperRef.current!);
      const x = (clientX - rect.left) / panelScale;
      const y = (clientY - rect.top) / panelScale;
      const current = viewRef.current;
      const scale = clampScale(to, 4);
      const k = scale / current.scale;
      moveView({ x: x - (x - current.x) * k, y: y - (y - current.y) * k, scale });
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const { x, y, scale } = viewRef.current;
      if (!e.ctrlKey && !e.metaKey) {
        const panelScale = getScale(wrapperRef.current!);
        return moveView({ x: x - e.deltaX / panelScale, y: y - e.deltaY / panelScale, scale });
      }
      // One notch of a mouse is many times what a pinch sends at once.
      const delta = Math.max(-25, Math.min(e.deltaY, 25));
      zoom(scale * Math.exp(-delta * 0.01), e);
    };

    let startScale = 1;
    const onGesture = (e: Event) => {
      e.preventDefault();
      if (e.type === 'gesturestart') startScale = viewRef.current.scale;
      const gesture = e as WheelEvent & { scale: number };
      zoom(startScale * gesture.scale, gesture);
    };

    svg.addEventListener('wheel', onWheel, { passive: false });
    svg.addEventListener('gesturestart', onGesture);
    svg.addEventListener('gesturechange', onGesture);
    return () => {
      svg.removeEventListener('wheel', onWheel);
      svg.removeEventListener('gesturestart', onGesture);
      svg.removeEventListener('gesturechange', onGesture);
    };
  }, [moveView, isEmpty]);

  const dragRef = useRef<{ x: number; y: number; view: View } | null>(null);
  const hasMovedRef = useRef(false);
  const [isDragging, setIsDragging] = useState(false);

  const startDrag = (e: MouseEvent) => {
    if (e.button !== 0) return;
    dragRef.current = { x: e.clientX, y: e.clientY, view: viewRef.current };
    hasMovedRef.current = false;
    setIsDragging(true);
  };

  const drag = (e: MouseEvent) => {
    if (!dragRef.current) return;
    const { x, y, view } = dragRef.current;
    const panelScale = getScale(wrapperRef.current!);
    const dx = (e.clientX - x) / panelScale;
    const dy = (e.clientY - y) / panelScale;
    if (!hasMovedRef.current && Math.hypot(dx, dy) < 3) return;
    hasMovedRef.current = true;
    moveView({ x: view.x + dx, y: view.y + dy, scale: view.scale });
  };

  const endDrag = () => {
    dragRef.current = null;
    setIsDragging(false);
  };

  return (
    <div ref={wrapperRef} className={styles.wrapper}>
      {isEmpty ? (
        empty
      ) : (
        <>
          <svg
            ref={svgRef}
            width={size.width}
            height={size.height}
            className={cx(styles.svg, isDragging && styles.dragging)}
            onMouseDown={startDrag}
            onMouseMove={drag}
            onMouseUp={endDrag}
            onMouseLeave={endDrag}
            onClickCapture={(e) => {
              if (hasMovedRef.current) e.stopPropagation();
            }}
          >
            <g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>{children}</g>
          </svg>
          {overlay?.(view, size)}
        </>
      )}
    </div>
  );
}
