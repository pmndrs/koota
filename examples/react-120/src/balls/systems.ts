import { Global, Not, R, type Entity, type World } from 'koota';
import { Dragging } from '../input/traits';
import { springActions } from '../springs/actions';
import { Scale } from '../springs/traits';
import { Time } from '../time/traits';
import { Ball, Bounds, IsIdle, Position, Velocity, WobbleCooldown, WobblesOnIdle } from './traits';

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

  world.query(Velocity, Not(Dragging)).eachRow((velocity, row) => {
    velocity.x[row] *= decay;
    velocity.y[row] *= decay;
  });
}

export function moveBodies(world: World) {
  const { delta } = world.get(Time)!;
  world.query(Position, R(Velocity), Not(Dragging)).eachRow((position, velocity, row) => {
    position.x[row] += velocity.x[row] * delta;
    position.y[row] += velocity.y[row] * delta;
  });
}

export function updateBallCollision(world: World) {
  const { delta } = world.get(Time)!;
  if (delta === 0) return;

  const circles: {
    entity: Entity;
    x: number;
    y: number;
    radius: number;
    left: number;
    mass: number;
    pushX: number;
    pushY: number;
  }[] = [];
  world
    .query(R(Ball, Position), Velocity)
    .select(R(Ball, Position))
    .each(({ radius: baseRadius }, { x, y }, entity) => {
      const radius = baseRadius * (entity.get(Scale)?.value ?? 1);
      circles.push({
        entity,
        x,
        y,
        radius,
        left: x - radius,
        mass: radius * radius,
        pushX: 0,
        pushY: 0,
      });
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
  const { width, height } = world.get(Bounds)!;
  const halfWidth = width / 2;
  const halfHeight = height / 2;

  const clampRow = (
    position: { x: number[]; y: number[] },
    velocity: { x: number[]; y: number[] },
    scaledRadius: number,
    row: number
  ) => {
    const minX = Math.min(scaledRadius, halfWidth);
    const maxX = width - minX;
    const minY = Math.min(scaledRadius, halfHeight);
    const maxY = height - minY;

    const x = position.x[row];
    const clampedX = Math.max(minX, Math.min(maxX, x));
    if (velocity.x[row] * (x - clampedX) > 0) velocity.x[row] *= -0.2;
    position.x[row] = clampedX;

    const y = position.y[row];
    const clampedY = Math.max(minY, Math.min(maxY, y));
    if (velocity.y[row] * (y - clampedY) > 0) velocity.y[row] *= -0.2;
    position.y[row] = clampedY;
  };

  world.query(Position, Velocity, R(Ball, Scale)).eachRow((position, velocity, ball, scale, row) => {
    clampRow(position, velocity, ball.radius[row] * scale.value[row], row);
  });
  world.query(Position, Velocity, R(Ball), Not(Scale)).eachRow((position, velocity, ball, row) => {
    clampRow(position, velocity, ball.radius[row], row);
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
