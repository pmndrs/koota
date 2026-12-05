import { Circle, Color, Position } from '../../sim';
import { createRemoved, type World } from 'koota';
import { Points } from '../trait/Points';

const normalize = (x: number, min: number, max: number) => (x - min) / (max - min);
const Removed = createRemoved();

export const syncThreeObjects = ({ world }: { world: World }) => {
  const entities = world.query(Position, Circle, Color);
  const removedEntities = world.query(Removed(Position, Circle, Color));

  const particlesEntity = world.queryFirst(Points);
  if (!particlesEntity) return;

  const particles = particlesEntity.get(Points)!.object;

  const positions = particles.geometry.attributes.position.array;
  const colors = particles.geometry.attributes.color.array;
  const sizes = particles.geometry.attributes.size.array;

  entities.each((position, circle, color, entity) => {
    const eid = entity.id();

    // Update positions
    positions[eid * 3] = position.x;
    positions[eid * 3 + 1] = position.y;
    positions[eid * 3 + 2] = position.z;

    // Update sizes
    sizes[eid] = circle.radius * 0.3;

    // Update colors
    colors[eid * 3] = normalize(color.r, 0, 255);
    colors[eid * 3 + 1] = normalize(color.g, 0, 255);
    colors[eid * 3 + 2] = normalize(color.b, 0, 255);
  });

  removedEntities.forEach((entity) => {
    sizes[entity.id()] = 0;
  });

  particles.geometry.attributes.position.needsUpdate = true;
  particles.geometry.attributes.color.needsUpdate = true;
  particles.geometry.attributes.size.needsUpdate = true;
};
