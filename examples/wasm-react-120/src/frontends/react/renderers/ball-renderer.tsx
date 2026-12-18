import { type Entity } from 'koota';
import { useActions, useTrait, useQuery } from 'koota/react';
import { Ref } from '../traits';
import { actions, traits } from '../../../balls';

const { Ball, Dragging, Position, WobblesOnHover } = traits;

export function BallRenderer() {
  const balls = useQuery(Ball, Position);
  return balls.map((entity) => <BallView key={entity} entity={entity} />);
}

function BallView({ entity }: { entity: Entity }) {
  const { wobbleBall } = useActions(actions);
  const { color, radius } = useTrait(entity, Ball)!;

  const handleInit = (div: HTMLDivElement | null) => {
    if (!div) return;
    entity.add(Ref(div));
    return () => {
      if (entity.isAlive()) entity.remove(Ref);
    };
  };

  const handlePointerEnter = () => {
    if (!entity.has(WobblesOnHover)) return;
    const wobble = entity.get(WobblesOnHover)!;
    wobbleBall(entity, wobble);
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    // Calculate offset from center of ball
    const position = entity.get(Position)!;
    entity.add(Dragging({ offset: [event.clientX - position.x, event.clientY - position.y] }));
    // Engage pointer capture
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    entity.remove(Dragging);
    event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const handlePointerCancel = () => entity.remove(Dragging);
  const handleLostPointerCapture = () => entity.remove(Dragging);

  const size = radius * 2;

  return (
    <div
      ref={handleInit}
      onPointerEnter={handlePointerEnter}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onLostPointerCapture={handleLostPointerCapture}
      className="ball"
      style={{
        width: size,
        height: size,
        backgroundColor: `rgb(${color[0]}, ${color[1]}, ${color[2]})`,
      }}
    />
  );
}
