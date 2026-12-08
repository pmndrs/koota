import type { Entity } from 'koota';
import { useActions, useQuery, useTrait, useWorld } from 'koota/react';
import { useCallback, useEffect } from 'react';
import Stats from 'stats.js';
import { ballActions } from '../../balls/actions';
import { Ball, Bounds, Position } from '../../balls/traits';
import { inputActions } from '../../input/actions';
import { schedule } from './schedule';
import { BallElement } from './traits';

export function Balls() {
  const world = useWorld();
  const balls = useQuery(Ball, Position);

  useEffect(() => {
    const fps = new Stats();
    fps.dom.style.pointerEvents = 'none';
    document.body.append(fps.dom);
    const { cancel } = inputActions(world);
    function resize() {
      world.set(Bounds, { width: window.innerWidth, height: window.innerHeight });
    }
    function frame() {
      for (const system of schedule) system(world);
      fps.update();
      frameId = requestAnimationFrame(frame);
    }
    window.addEventListener('resize', resize);
    window.addEventListener('blur', cancel);
    let frameId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(frameId);
      fps.dom.remove();
      window.removeEventListener('resize', resize);
      window.removeEventListener('blur', cancel);
      cancel();
    };
  }, [world]);

  return balls.map((entity) => <BallView key={entity} entity={entity} />);
}

function BallView({ entity }: { entity: Entity }) {
  const { hover } = useActions(ballActions);
  const { grab, move, release } = useActions(inputActions);
  const ball = useTrait(entity, Ball);
  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;
      entity.add(BallElement(element));
      return () => {
        if (entity.isAlive()) entity.remove(BallElement);
      };
    },
    [entity]
  );
  if (!ball) return null;
  const { radius, color } = ball;
  return (
    <div
      ref={attach}
      className="ball"
      style={{
        width: radius * 2,
        height: radius * 2,
        backgroundColor: `rgb(${color.r}, ${color.g}, ${color.b})`,
      }}
      onPointerEnter={() => hover(entity)}
      onPointerDown={(event) => {
        if (grab(entity, event, entity.get(Position)!)) {
          event.currentTarget.setPointerCapture(event.pointerId);
        }
      }}
      onPointerMove={(event) => move(entity, event)}
      onPointerUp={(event) => release(entity, event.pointerId)}
      onPointerCancel={(event) => release(entity, event.pointerId)}
      onLostPointerCapture={(event) => release(entity, event.pointerId)}
    />
  );
}
