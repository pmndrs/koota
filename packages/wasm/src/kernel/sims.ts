// Two of Koota's example simulations, written once against the API they use, so the same source
// runs on Koota and on the core in Rust. They differ from the examples only where a comparison
// needs it: a seeded generator instead of Math.random, a fixed time step, and no trigonometry,
// whose last bits differ between JS and Rust.

/** The part of Koota's API the simulations use. */
export type Api = {
  trait: (schema?: Record<string, number>) => any;
  createWorld: () => any;
  createAdded: () => (...traits: any[]) => any;
  Self: unknown;
  Not: (...traits: any[]) => any;
};

export type Simulation = {
  frame(): void;
  /** Sums that do not depend on the order entities are visited in. */
  checksum(): number[];
  world: any;
};

/** Mulberry32. The Rust side draws the same numbers from the same seed. */
function createRandom(seed: number) {
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, range: (min: number, max: number) => next() * (max - min) + min };
}

/** examples/add-remove: bodies fall, die below the floor and are replaced, with random tags. */
export function createAddRemove(api: Api, bodies: number, seed: number): Simulation {
  const { trait, createWorld, createAdded, Self } = api;
  const { next, range } = createRandom(seed);
  const GRAVITY = -9.81 * 2;
  const FLOOR = -1000;

  const Position = trait({ x: 0, y: 0, z: 0 });
  const Velocity = trait({ x: 0, y: 0 });
  const Mass = trait({ value: 0 });
  const Circle = trait({ radius: 0 });
  const Color = trait({ r: 0, g: 0, b: 0, a: 0 });
  const Time = trait({ last: 0, delta: 0 });
  // Random combinations of 100 tags would create a table for almost every body.
  const Dummies = Array.from({ length: 100 }, () => trait().setStorage('sparse'));
  const Added = createAdded();

  const world = createWorld();
  world.add(Time);
  const addBody = () => world.spawn(Position, Velocity, Mass, Circle, Color);
  for (let i = 0; i < bodies; i++) addBody();

  function setInitial() {
    world
      .query(Added(Position, Velocity, Mass, Circle, Color), Self)
      .each((position: any, velocity: any, mass: any, circle: any, color: any, entity: any) => {
        position.x = range(-400, 400);
        position.y = range(-900, 100);
        position.z = range(-50, 50);
        velocity.x = range(-50, 50);
        velocity.y = range(0, 50);

        const count = Math.floor(next() * 20);
        for (let j = 0; j < count; j++) entity.add(Dummies[Math.floor(next() * 100)]);
        mass.value = 1 + count;
        circle.radius = mass.value;

        color.r = range(0, 255);
        color.g = range(0, 255);
        color.b = range(0, 255);
      });
  }

  function updateTime() {
    const time = world.get(Time)!;
    time.last += 1;
    time.delta = 1 / 30;
    world.set(Time, time);
  }

  function updateGravity() {
    const { delta } = world.get(Time)!;
    world.query(Velocity).each((velocity: any) => {
      velocity.y += GRAVITY * delta;
    });
  }

  function moveBodies() {
    const { delta } = world.get(Time)!;
    world.query(Position, Velocity).each((position: any, velocity: any) => {
      position.x += velocity.x * delta;
      position.y += velocity.y * delta;
    });
  }

  function recycleBodies() {
    const entities = world.query(Position, Circle, Mass, Velocity, Color);
    entities.select(Position, Self).each((position: any, entity: any) => {
      if (position.y < FLOOR) {
        entity.destroy();
        addBody();
      }
    });
  }

  return {
    world,
    frame() {
      setInitial();
      updateTime();
      updateGravity();
      moveBodies();
      recycleBodies();
    },
    checksum() {
      const sums = [0, 0, 0, 0];
      world
        .query(Position, Circle, Mass, Velocity, Color)
        .each((position: any, _circle: any, mass: any) => {
          sums[0] += 1;
          sums[1] += Math.floor(position.x);
          sums[2] += Math.floor(position.y);
          sums[3] += mass.value;
        });
      return sums;
    },
  };
}

/** examples/n-body: every body pulls on every other, walked by table. */
export function createNBody(api: Api, bodies: number, seed: number): Simulation {
  const { trait, createWorld, createAdded, Not } = api;
  const { range } = createRandom(seed);
  const SPEED = 10000;
  const STICKY = 10000;
  const BASE_MASS = 0.1;
  const VAR_MASS = 0.8;
  const INITIAL_C = 12000;
  const MAX_RADIUS = 70;
  const CENTRAL_MASS = 12000;

  const Position = trait({ x: 0, y: 0 });
  const Velocity = trait({ x: 0, y: 0 });
  const Mass = trait({ value: 0 });
  const Circle = trait({ radius: 0 });
  const Color = trait({ r: 0, g: 0, b: 0, a: 0 });
  const Acceleration = trait({ x: 0, y: 0 });
  const IsCentralMass = trait().setStorage('sparse');
  const Repulse = trait({ force: 0, decay: 0, delay: 0 });
  const Time = trait({ last: 0, delta: 0 });
  const bodyTraits = [Position, Velocity, Mass, Circle, Acceleration];
  const Added = createAdded();

  const world = createWorld();
  world.add(Time);
  for (let i = 0; i < bodies; i++) {
    const entity = world.spawn(Position, Velocity, Mass, Circle, Color, Acceleration);
    if (i === 0) entity.add(IsCentralMass);
  }

  function setInitial() {
    const added = world.query(Added(...bodyTraits));
    const centralMasses = world.query(Added(...bodyTraits, IsCentralMass));

    added.each((position: any, velocity: any, mass: any, circle: any) => {
      if (mass.value === 0) {
        position.x = range(-4000, 4000);
        position.y = range(-100, 100);
        mass.value = BASE_MASS + range(0, VAR_MASS);

        // The velocity of a circular orbit, at a right angle to the position.
        if (position.x !== 0 || position.y !== 0) {
          const radius = Math.sqrt(position.x * position.x + position.y * position.y);
          const normX = position.x / radius;
          const normY = position.y / radius;
          const v = Math.sqrt(INITIAL_C / radius / mass.value / SPEED);
          velocity.x = -normY * v;
          velocity.y = normX * v;
        }
        circle.radius = MAX_RADIUS * (mass.value / (BASE_MASS + VAR_MASS)) + 1;
      }
    });

    centralMasses.each((position: any, velocity: any, mass: any, circle: any) => {
      position.x = 0;
      position.y = 0;
      velocity.x = 0;
      velocity.y = 0;
      mass.value = CENTRAL_MASS;
      circle.radius = MAX_RADIUS / 1.5;
    });
  }

  function updateTime() {
    const time = world.get(Time)!;
    time.last += 1;
    time.delta = 1 / 60;
    world.set(Time, time);
  }

  function updateGravity() {
    const tables = world.query(...bodyTraits).tables();
    const { delta } = world.get(Time)!;

    for (const { table } of tables) {
      const [position, velocity, mass, , acceleration] = table.columns;
      const currentPosX = position.x;
      const currentPosY = position.y;
      const currentVelX = velocity.x;
      const currentVelY = velocity.y;
      const currentMass = mass.value;
      const currentAccX = acceleration.x;
      const currentAccY = acceleration.y;

      for (let currentOffset = 0; currentOffset < table.count; currentOffset++) {
        const currentX = currentPosX[currentOffset];
        const currentY = currentPosY[currentOffset];
        const bodyMass = +currentMass[currentOffset];

        currentAccX[currentOffset] = 0;
        currentAccY[currentOffset] = 0;

        for (const { table: targetTable } of tables) {
          const [targetPosition, , targetBodyMass] = targetTable.columns;
          const targetPosX = targetPosition.x;
          const targetPosY = targetPosition.y;
          const targetMass = targetBodyMass.value;

          for (let targetOffset = 0; targetOffset < targetTable.count; targetOffset++) {
            if (table === targetTable && currentOffset === targetOffset) continue;

            const dx = targetPosX[targetOffset] - currentX;
            const dy = targetPosY[targetOffset] - currentY;
            let distanceSquared = dx * dx + dy * dy;
            if (distanceSquared < STICKY) distanceSquared = STICKY;

            const distance = Math.sqrt(distanceSquared);
            const forceMagnitude = (bodyMass * +targetMass[targetOffset]) / distanceSquared;

            currentAccX[currentOffset] += (dx / distance) * forceMagnitude;
            currentAccY[currentOffset] += (dy / distance) * forceMagnitude;
          }
        }

        currentVelX[currentOffset] += (currentAccX[currentOffset] * delta) / bodyMass;
        currentVelY[currentOffset] += (currentAccY[currentOffset] * delta) / bodyMass;
      }
    }
  }

  function handleRepulse() {
    // Nothing repels until a user clicks, so the system only finds its query empty.
    const repulsors = world.query(Repulse, Position, Circle);
    if (repulsors.length === 0) return;
    throw new Error('The simulation spawns no repulsors.');
  }

  function moveBodies() {
    const { delta } = world.get(Time)!;
    world.query(Position, Velocity).each((position: any, velocity: any) => {
      position.x += SPEED * velocity.x * delta;
      position.y += SPEED * velocity.y * delta;
    });
  }

  function colorFromSpeed(speed: number) {
    let f = (speed / 8) * Math.sqrt(SPEED);
    f = Math.min(f, 1.0);
    const fRed = Math.max(0, f - 0.2) / 0.8;
    const fGreen = Math.max(0, f - 0.7) / 0.3;
    return {
      r: Math.floor(fRed * 255),
      g: Math.floor(fGreen * 255),
      b: Math.floor(f * 155 + 100),
      a: 255,
    };
  }

  function updateColor() {
    world.query(Velocity, Color, Not(Repulse)).each((velocity: any, color: any) => {
      const speed = Math.sqrt(velocity.x * velocity.x + velocity.y * velocity.y);
      const { r, g, b, a } = colorFromSpeed(speed);
      color.r = r;
      color.g = g;
      color.b = b;
      color.a = a;
    });
  }

  return {
    world,
    frame() {
      setInitial();
      updateTime();
      updateGravity();
      handleRepulse();
      moveBodies();
      updateColor();
    },
    checksum() {
      const sums = [0, 0, 0, 0];
      world.query(Position, Color).each((position: any, color: any) => {
        sums[0] += 1;
        sums[1] += Math.floor(position.x);
        sums[2] += Math.floor(position.y);
        sums[3] += color.b;
      });
      return sums;
    },
  };
}
