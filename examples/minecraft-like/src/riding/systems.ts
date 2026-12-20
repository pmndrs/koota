import { R, Self, system } from 'koota';
import { Vector3 } from 'three';
import { Camera, Follows, IsFirstPerson } from '../camera/traits';
import { Input } from '../characters/traits';
import { Player } from '../player/traits';
import { Position, Rotation } from '../transform';
import { ridingActions } from './actions';
import { Rideable, Rides } from './traits';

// Copy the rider’s movement and jump requests to their mount.
export const updateMountInput = system((world) => {
  world.query(Rides('*'), R(Input)).each((mount, input) => {
    if (!mount.has(Input)) return;

    mount.set(Input, { x: input.x, y: input.y, jump: input.jump });
  });
});

// Carries out mount requests inside the tick, after physics has settled and before riders and the
// camera are placed, so the rider and the camera move in the same frame.
export const updateMounting = system((world) => {
  const player = world.queryFirst(Player, Input);
  if (!player?.get(Input)?.mount) return;
  player.set(Input, { mount: false });
  ridingActions(world).toggle();
});

const seatOffset = new Vector3();

// Runs after physics so riders sit on wherever their mount ended up this frame.
export const updateRiders = system((world) => {
  world.query(Rides('*'), Position, Rotation, Self).each((mount, position, rotation, rider) => {
    const mountPosition = mount.get(Position);
    const mountRotation = mount.get(Rotation);
    const seat = mount.get(Rideable)?.seat;
    if (!mountPosition || !mountRotation || !seat) return;

    seatOffset.copy(seat).applyQuaternion(mountRotation);
    position.copy(mountPosition).add(seatOffset);

    // A first-person rider keeps looking around while the mount turns underneath.
    const looksAround = world.queryFirst(Camera, IsFirstPerson, Follows(rider)) !== undefined;
    if (!looksAround) rotation.copy(mountRotation);
  });
});
