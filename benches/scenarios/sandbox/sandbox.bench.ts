/**
 * A large world that mostly rests, with a few busy characters that hold many traits and several
 * kinds of relation.
 *
 * This is the Minecraft-like example with more players and pigs. Nine entities in ten are blocks
 * that nothing writes. Characters wander, fall, land on blocks and change state. Players carry
 * three items and hold one, mine blocks, ride pigs and are followed by a camera. A frame replaces
 * 1 block in about 128 as the terrain regenerates, switches the item one player holds and, every
 * 16 frames, has a player mount or leave a pig.
 *
 * The cost of a frame is in single entities and not in long walks. Characters look up blocks
 * through a grid, and systems ask small questions such as who rides this pig.
 *
 * The grid is kept by query events, which is part of the simulation. The reactive row adds a
 * front end that subscribes as the example's hooks do and copies positions with a walk. The
 * difference to headless is the front end.
 */
import { assert, bench, group } from '@pmndrs/labs';
import { createWorld, Global, Not, R, Self, whenSettled, type Entity } from 'koota';
import { COUNT } from '../../size';
import { warmTraits } from '../../warm-traits';
import { warmWalks } from '../../warm-walks';
import {
  Block,
  BlockDamage,
  BlockKind,
  BoxCollider,
  Camera,
  CarriedBy,
  CharacterController,
  Follows,
  HeldBy,
  Input,
  IsAirborne,
  IsFirstPerson,
  IsGrounded,
  IsIdle,
  IsRiding,
  IsWalking,
  Item,
  Locomotion,
  Mining,
  Pig,
  PlaneCollider,
  Player,
  Position,
  Ref,
  Reveal,
  Rideable,
  Rides,
  Rotation,
  Terrain,
  Time,
  Velocity,
  Wander,
} from './traits';

function createSandbox(frontEnd: 'headless' | 'reactive') {
  const world = createWorld();
  world.add(Time);
  const playerCount = COUNT / 128;
  const pigCount = COUNT / 16;
  // The rest is a player's camera and three items each, and the ground
  const blockCount = COUNT - playerCount * 5 - pigCount - 1;
  const depth = Math.ceil(blockCount / 32);
  let frames = 0;
  let replaced = 0;

  const grid = new Map<number, Entity>();
  const cellOf = (x: number, z: number) => Math.round(z) * 32 + Math.round(x);
  world.onEnter([Block, Position], (block) => {
    const { x, z } = block.get(Position)!;
    grid.set(cellOf(x, z), block);
  });
  world.onExit([Block, Position], (block) => {
    const { x, z } = block.get(Position)!;
    grid.delete(cellOf(x, z));
  });

  const drawnBlocks = new Set<Entity>();
  const isWalking = new Map<Entity, boolean>();
  const inHand = new Map<Entity, Entity | undefined>();
  if (frontEnd === 'reactive') {
    world.onEnter([Block, BlockKind], (block) => drawnBlocks.add(block));
    world.onExit([Block, BlockKind], (block) => drawnBlocks.delete(block));
    const mount = (character: Entity) => {
      character.add(Ref);
      isWalking.set(character, false);
      const refresh = whenSettled(() => {
        isWalking.set(character, world.has(character) && character.has(IsWalking));
      });
      character.onAdd(IsWalking, refresh);
      character.onRemove(IsWalking, refresh);
    };
    world.onEnter([Pig, Position], mount);
    world.onEnter([Player, Position], (player) => {
      mount(player);
      const refresh = whenSettled(() => inHand.set(player, world.queryFirst(Item, HeldBy(player))));
      world.onEnter([Item, HeldBy(player)], refresh);
      world.onExit([Item, HeldBy(player)], refresh);
    });
  }

  const spawnBlock = (slot: number) => {
    const at = Position({ x: slot % 32, y: 0.5, z: Math.floor(slot / 32) });
    // Leaves are neither solid nor mined
    if (slot % 4 === 3) return world.spawn(Block, Terrain, BlockKind({ kind: 'leaves' }), at);
    return world.spawn(Block, Terrain, BlockKind, at, BoxCollider, BlockDamage);
  };
  const blocks = Array.from({ length: blockCount }, (_, slot) => spawnBlock(slot));
  world.spawn(PlaneCollider, Position);

  const pigs = Array.from({ length: pigCount }, (_, i) =>
    world.spawn(
      Pig,
      Wander({ timer: i / pigCount }),
      Rideable,
      CharacterController({ maxSpeed: 7, acceleration: 40, turnSpeed: 6 }),
      Locomotion,
      Input,
      Position({ x: (i * 5) % 32, y: 2, z: (i * 3) % depth }),
      Rotation,
      Velocity,
      BoxCollider({ size: { x: 0.9, y: 0.9, z: 0.9 } })
    )
  );
  const players = Array.from({ length: playerCount }, (_, i) =>
    world.spawn(
      Player,
      CharacterController,
      Locomotion,
      Input,
      Position({ x: (i * 9) % 32, y: 3, z: (i * 2) % depth }),
      Rotation,
      Velocity,
      BoxCollider({ size: { x: 0.6, y: 2, z: 0.6 } })
    )
  );
  const items = players.map((player) =>
    ['hammer', 'block', 'torch'].map((kind) => world.spawn(Item({ kind }), CarriedBy(player)))
  );
  players.forEach((player, i) => {
    items[i][0].add(HeldBy(player));
    const camera = world.spawn(Camera, Position, Rotation, Follows(player));
    if (i & 1) camera.add(IsFirstPerson);
  });

  const replaceBlock = (slot: number) => {
    blocks[slot].destroy();
    blocks[slot] = spawnBlock(slot);
    blocks[slot].add(Reveal);
  };

  const build = () => {
    for (let i = 0; i < COUNT / 128; i++) {
      // Coprime with every block count, so the sweep visits all of them
      replaceBlock((replaced * 7919) % blockCount);
      replaced = (replaced + 1) % blockCount;
    }
    world.query(Reveal, Self).each((reveal, block) => {
      reveal.elapsed++;
      if (reveal.elapsed >= reveal.delay + reveal.duration) block.remove(Reveal);
    });
  };

  const mine = () => {
    for (let i = 0; i < playerCount; i++) {
      const player = players[i];
      if ((frames + i) % 8 !== 0) continue;
      const block = player.targetFor(Mining);
      if (block === undefined) {
        // A slot that holds a solid block
        const slot = ((frames * 3 + i * 17) % (blockCount >> 2)) * 4;
        player.add(Mining(blocks[slot]));
        continue;
      }
      const damage = block.get(BlockDamage)!;
      if (damage.hits + 1 < damage.hitsToBreak) {
        block.set(BlockDamage, { hits: damage.hits + 1 });
      } else {
        const { x, z } = block.get(Position)!;
        replaceBlock(z * 32 + x);
      }
    }
  };

  const equip = () => {
    const i = frames & (playerCount - 1);
    const player = players[i];
    for (const held of world.query(HeldBy(player)).toArray()) held.remove(HeldBy(player));
    const kind = ['hammer', 'block', 'torch'][Math.floor(frames / playerCount) % 3];
    for (const item of world.query(Item, CarriedBy(player)).toArray()) {
      if (item.get(Item)!.kind === kind) item.add(HeldBy(player));
    }
  };

  const steer = () => {
    world.query(Player, Input).each((input) => {
      input.x = Math.sin(frames / 40);
      input.y = Math.cos(frames / 40);
      input.jump = frames % 64 === 0;
    });
    world.query(Wander, Input, R(Global(Time)), Self).each((wander, input, { delta }, pig) => {
      if (world.queryFirst(Rides(pig)) !== undefined) return;
      wander.timer -= delta;
      if (wander.timer <= 0) {
        const rests = wander.heading.x !== 0 || wander.heading.y !== 0;
        wander.heading.x = rests ? 0 : wander.speed;
        wander.heading.y = rests ? 0 : -wander.speed;
        wander.timer = rests ? wander.minRest : wander.maxWalk;
      }
      input.x = wander.heading.x;
      input.y = wander.heading.y;
      input.jump = false;
    });
    world.query(Rides('*'), R(Input)).each((pig, { x, y, jump }) => pig.set(Input, { x, y, jump }));

    world
      .query(R(CharacterController, Input, Global(Time)), Rotation, Velocity, Self)
      .each((controller, input, { delta }, rotation, velocity, character) => {
        const grounded = character.has(IsGrounded);
        const change = Math.min(1, controller.acceleration * delta);
        velocity.x += (input.x * controller.maxSpeed - velocity.x) * change;
        velocity.z += (-input.y * controller.maxSpeed - velocity.z) * change;
        const camera = world.queryFirst(Camera, IsFirstPerson, Follows(character));
        if (camera === undefined) rotation.y += (input.x - rotation.y) * controller.turnSpeed * delta;
        if (grounded && input.jump) {
          velocity.y = controller.jumpSpeed;
          character.remove(IsGrounded);
        } else if (!grounded) velocity.y += controller.gravity * delta;
      });
  };

  const collide = () => {
    world.query(Position, R(Velocity, Global(Time))).each((position, velocity, { delta }) => {
      position.x = Math.min(31, Math.max(0, position.x + velocity.x * delta));
      position.y += velocity.y * delta;
      position.z = Math.min(depth - 1, Math.max(0, position.z + velocity.z * delta));
    });
    const planes = world.query(R(PlaneCollider, Position));
    world
      .query(Position, Velocity, R(BoxCollider), Self)
      .each((position, velocity, { size }, body) => {
        let floor = -Infinity;
        planes.each((_, plane) => {
          floor = Math.max(floor, plane.y);
        });
        for (let x = -1; x <= 1; x++) {
          for (let z = -1; z <= 1; z++) {
            const block = grid.get(cellOf(position.x + x, position.z + z));
            const box = block?.get(BoxCollider);
            if (!block || !box) continue;
            const at = block.get(Position)!;
            const overlapsX = Math.abs(at.x - position.x) < (box.size.x + size.x) / 2;
            const overlapsZ = Math.abs(at.z - position.z) < (box.size.z + size.z) / 2;
            if (overlapsX && overlapsZ) floor = Math.max(floor, at.y + box.size.y / 2);
          }
        }
        const rest = floor + size.y / 2;
        if (position.y <= rest && velocity.y <= 0) {
          position.y = rest;
          velocity.y = 0;
          body.add(IsGrounded);
        } else if (position.y > rest) body.remove(IsGrounded);
      });
    world.query(Locomotion, R(Velocity), Not(IsRiding), Self).each((velocity, character) => {
      const speed = Math.abs(velocity.x) + Math.abs(velocity.z);
      const state = !character.has(IsGrounded) ? IsAirborne : speed > 0.1 ? IsWalking : IsIdle;
      if (!character.has(state)) Locomotion.enter(character, state);
    });
  };

  const ride = () => {
    if (frames % 16 === 0) {
      const i = (frames / 16) % playerCount;
      const player = players[i];
      const pig = player.targetFor(Rides);
      if (pig !== undefined) {
        player.remove(Rides(pig));
        player.add(Velocity({ x: 0, y: 8, z: 0 }));
        Locomotion.enter(player, IsAirborne);
      } else {
        // A rider without a velocity drops out of every physics walk
        player.remove(Velocity, IsGrounded);
        player.add(Rides(pigs[(frames / 16 + i) % pigCount]));
        Locomotion.enter(player, IsRiding);
      }
    }
    world.query(Rides('*'), Position, Rotation).each((pig, position, rotation) => {
      const at = pig.get(Position)!;
      const { seat } = pig.get(Rideable)!;
      position.x = at.x + seat.x;
      position.y = at.y + seat.y;
      position.z = at.z + seat.z;
      rotation.y = pig.get(Rotation)!.y;
    });
    world.query(Camera, Follows('*'), Position).each((target, position) => {
      const at = target.get(Position)!;
      position.x = at.x;
      position.y = at.y + 4;
      position.z = at.z + 6;
    });
  };

  const draw = () => {
    world.query(R(Position), Ref).each((position, ref) => {
      ref.position.x = position.x;
      ref.position.y = position.y;
      ref.position.z = position.z;
    });
    world.query(R(Rotation), Ref).each((rotation, ref) => {
      ref.rotation.y = rotation.y;
    });
  };

  const frame = () => {
    build();
    mine();
    equip();
    steer();
    collide();
    ride();
    if (frontEnd === 'reactive') draw();
    // Shared by the cycles of every system, so a long run repeats the same work
    frames = (frames + 1) % 49_152;
  };

  const checksum = () => {
    let sum = 0;
    for (const character of [...players, ...pigs]) {
      const { x, y, z } = character.get(Position)!;
      sum += x + y * 2 + z * 3 + character.get(Rotation)!.y;
    }
    return sum;
  };

  const check = () => {
    assert.equal(world.query(Block).length, blockCount);
    assert.equal(grid.size, blockCount);
    assert.equal(world.query(Item, CarriedBy('*')).length, playerCount * 3);
    assert.equal(world.query(Item, HeldBy('*')).length, playerCount);
    assert.equal(Number.isFinite(checksum()), true);
    if (frontEnd === 'reactive') {
      assert.equal(drawnBlocks, new Set(blocks));
      for (const character of [...players, ...pigs]) {
        assert.equal(isWalking.get(character), character.has(IsWalking));
        assert.equal(character.get(Ref)!.position, character.get(Position)!);
      }
      for (const player of players) {
        assert.equal(inHand.get(player), world.queryFirst(Item, HeldBy(player)));
      }
    }
    return COUNT;
  };

  return { world, frame, checksum, check };
}

group(`sandbox ${COUNT} @sandbox @projection @relation`, () => {
  for (const frontEnd of ['headless', 'reactive'] as const) {
    bench(frontEnd, function* () {
      warmWalks();
      warmTraits();
      const sandbox = createSandbox(frontEnd);
      for (let i = 0; i < 96; i++) sandbox.frame();
      assert.equal(sandbox.checksum(), COUNT === 512 ? 1570.998230674122 : 759922.9516583545);
      yield { bench: sandbox.frame, snapshot: sandbox.check };
      sandbox.world.destroy();
    }).baseline(frontEnd === 'headless');
  }
});
