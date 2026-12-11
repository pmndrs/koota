import { access, Global, Not, R, type World } from 'koota';
import { Dragging } from '../input/traits';
import { springActions } from '../springs/actions';
import { Scale } from '../springs/traits';
import { Time } from '../time/traits';
import { Ball, Bounds, IsIdle, Position, Velocity, WobbleCooldown, WobblesOnIdle } from './traits';

const balls = access(Ball);
const positions = access(Position);

export function updateDragging(world: World) {
  world
    .query(Position, Velocity, R(Dragging, Global(Time)))
    .each((position, velocity, drag, { delta }) => {
      const oldX = position.x;
      const oldY = position.y;

      position.x = drag.x - drag.offsetX;
      position.y = drag.y - drag.offsetY;

      // Smooth pointer motion into the velocity the ball keeps on release.
      const alpha = 1 - 0.5 ** (delta * 60);
      const invDelta = delta > 0 ? 1 / delta : 0;
      const targetVX = (position.x - oldX) * invDelta;
      const targetVY = (position.y - oldY) * invDelta;
      velocity.x += (targetVX - velocity.x) * alpha;
      velocity.y += (targetVY - velocity.y) * alpha;
    });
}

export function applyFriction(world: World) {
  const { delta } = world.get(Time)!;
  const decay = Math.pow(0.95, delta * 60);

  world.query(Velocity, Not(Dragging)).each((velocity) => {
    velocity.x *= decay;
    velocity.y *= decay;
  });
}

export function moveBodies(world: World) {
  world
    .query(Position, R(Velocity), Not(Dragging), R(Global(Time)))
    .each((position, velocity, { delta }) => {
      position.x += velocity.x * delta;
      position.y += velocity.y * delta;
    });
}

export function updateBallCollision(world: World) {
  const { delta } = world.get(Time)!;
  if (delta === 0) return;

  const circles = world.query(Ball, Position, Velocity).map((entity) => {
    const { x, y } = positions.read(world, entity);
    const radius = balls.read(world, entity).radius * (entity.get(Scale)?.value ?? 1);
    return { entity, x, y, radius, left: x - radius, mass: radius * radius, pushX: 0, pushY: 0 };
  });
  circles.sort((a, b) => a.left - b.left);

  for (let i = 0; i < circles.length; i++) {
    const a = circles[i];
    const right = a.x + a.radius;
    for (let j = i + 1; j < circles.length; j++) {
      const b = circles[j];
      // Later circles start even farther right, so none of them can overlap a.
      if (b.left >= right) break;

      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const reach = a.radius + b.radius;
      const distanceSquared = dx * dx + dy * dy;
      if (reach <= 0 || distanceSquared >= reach * reach) continue;

      // Split the overlap impulse in proportion to the other ball's area.
      const impulse = (reach - Math.sqrt(distanceSquared)) / (reach * delta);
      const totalMass = a.mass + b.mass;
      const shareA = (impulse * b.mass) / totalMass;
      const shareB = (impulse * a.mass) / totalMass;
      a.pushX += dx * shareA;
      a.pushY += dy * shareA;
      b.pushX -= dx * shareB;
      b.pushY -= dy * shareB;
    }
  }

  world.defer(() => {
    for (const { entity, pushX, pushY } of circles) {
      if (pushX === 0 && pushY === 0) continue;
      const velocity = entity.get(Velocity)!;
      entity.set(Velocity, { x: velocity.x + pushX, y: velocity.y + pushY });
    }
  });
}

export function collideWithWalls(world: World) {
  world
    .query(Position, Velocity, R(Ball, Global(Bounds)))
    .each((position, velocity, { radius }, bounds, entity) => {
      const scale = entity.get(Scale)?.value ?? 1;
      const scaledRadius = radius * scale;

      const minX = Math.min(scaledRadius, bounds.width / 2);
      const maxX = bounds.width - minX;
      const minY = Math.min(scaledRadius, bounds.height / 2);
      const maxY = bounds.height - minY;

      const clampedX = Math.max(minX, Math.min(maxX, position.x));
      if (velocity.x * (position.x - clampedX) > 0) velocity.x *= -0.2;
      position.x = clampedX;

      const clampedY = Math.max(minY, Math.min(maxY, position.y));
      if (velocity.y * (position.y - clampedY) > 0) velocity.y *= -0.2;
      position.y = clampedY;
    });
}

export function updateIdleStatus(world: World) {
  // Add IsIdle to stopped balls
  world.query(R(Ball, Velocity), Not(IsIdle), Not(Dragging)).each((_ball, velocity, entity) => {
    const speed = Math.sqrt(velocity.x ** 2 + velocity.y ** 2);
    if (speed < 0.1) entity.add(IsIdle);
  });

  // Remove IsIdle from moving balls
  world.query(R(Ball, Velocity), IsIdle, Not(Dragging)).each((_ball, velocity, entity) => {
    const speed = Math.sqrt(velocity.x ** 2 + velocity.y ** 2);
    if (speed >= 0.1) entity.remove(IsIdle);
  });

  // Remove IsIdle from dragged balls
  world.query(Ball, IsIdle, Dragging).forEach((entity) => {
    entity.remove(IsIdle);
  });
}

export function tickWobbleCooldowns(world: World) {
  world.query(WobbleCooldown, R(Global(Time))).each((cooldown, { delta }, entity) => {
    cooldown.remaining -= delta;
    if (cooldown.remaining <= 0) entity.remove(WobbleCooldown);
  });
}

export function updateIdleWobble(world: World) {
  const { impulse } = springActions(world);
  const { current } = world.get(Time)!;

  world.query(R(WobblesOnIdle), IsIdle, Not(WobbleCooldown)).each((wobblesOnIdle, entity) => {
    if (current < wobblesOnIdle.startsAt) return;
    impulse(entity, wobblesOnIdle.strength);
    entity.add(WobbleCooldown({ remaining: wobblesOnIdle.cooldown }));
  });
}
