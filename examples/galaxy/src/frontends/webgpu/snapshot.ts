import { R, type ReadonlyColumns, Row, type TraitRecord, type World } from 'koota';
import { BlackHole } from '../../black-holes/traits';
import { Mass, Position } from '../../bodies/traits';
import { Gas } from '../../gas/traits';
import { SOFTENING } from '../../gravity/config';
import { DarkMatter } from '../../halo/traits';
import { Measurements } from '../../measurements/traits';
import { NuclearOrbit } from '../../nucleus/traits';
import { Star } from '../../stars/traits';
import { Pace, Time } from '../../time/traits';
import { gasFlow } from './gas-flow';
import type { Renderer } from './renderer';
import { placeDarkMatter, placeLuminous } from './sprites';
import { Flash, Playback, Sprite, WebGPURenderer } from './traits';

type Upload = {
  layer: 'gas' | 'stars' | 'darkMatter';
  column: keyof Renderer['layers']['gas']['columns'];
  width: number;
  values: Float32Array<ArrayBuffer>;
};

export type Snapshot = ReturnType<typeof snapshot>;

// Sinking can move the black hole between gas particles while the galaxy stays put.
// Center the marker on the nearby gas and stars within the same search radius.
// Give each particle one vote so a newborn cluster can't pull the camera with its light.
function nucleusPosition(position: TraitRecord<typeof Position>, uploads: Upload[]) {
  const radius = 3 * SOFTENING;
  let { x, y, z } = position;
  // Refine the center with a smooth falloff. The hole alone gives its exact position.
  for (let pass = 0; pass < 4; pass++) {
    let sx = position.x;
    let sy = position.y;
    let sz = position.z;
    let total = 1;
    for (const { column, layer, values } of uploads) {
      if (column !== 'position' || layer === 'darkMatter') continue;
      for (let i = 0; i < values.length; i += 3) {
        const dx = values[i] - x;
        const dy = values[i + 1] - y;
        const dz = values[i + 2] - z;
        const u = 1 - (dx * dx + dy * dy + dz * dz) / (radius * radius);
        if (u <= 0) continue;
        const weight = u * u * u;
        sx += weight * values[i];
        sy += weight * values[i + 1];
        sz += weight * values[i + 2];
        total += weight;
      }
    }
    x = sx / total;
    y = sy / total;
    z = sz / total;
  }

  // Never move the marker more than one softening length from the simulated hole.
  const dx = x - position.x;
  const dy = y - position.y;
  const dz = z - position.z;
  const scale = SOFTENING / Math.max(SOFTENING, Math.hypot(dx, dy, dz));
  return { x: position.x + dx * scale, y: position.y + dy * scale, z: position.z + dz * scale };
}

/**
 * Only the worker walks the galaxy. Copy live sprite rows into a single transferable buffer
 * that comes back once playback has its copy. A gas particle can turn into at most one star.
 */
export function snapshot(
  world: World,
  visible: boolean,
  data: Float32Array<ArrayBuffer>,
  flow?: Float32Array<ArrayBuffer>,
  gasEdited = false
) {
  placeLuminous(world);
  if (visible) placeDarkMatter(world);
  const uploads: Upload[] = [];
  let cursor = 0;

  // Concatenate each field across tables so playback can follow a key between rows.
  function collect(
    layer: Upload['layer'],
    length: number,
    fields: (keyof ReadonlyColumns<typeof Sprite>)[]
  ) {
    const columns = fields.map((field) => {
      const width = field === 'state' ? 4 : field === 'position' || field === 'drift' ? 3 : 1;
      const values = data.subarray(cursor, cursor + length * width);
      cursor += length * width;
      if (length) uploads.push({ layer, column: field, width, values });
      return { field, width, values };
    });
    return (sprite: ReadonlyColumns<typeof Sprite>, count: number, offset: number) => {
      for (const { field, width, values } of columns) {
        values.set(sprite[field].subarray(0, count * width), offset * width);
      }
    };
  }

  const gas = world.query(Sprite, Gas).select(R(Sprite));
  const copyGas = collect('gas', gas.length, ['key', 'position', 'size', 'state', 'drift']);
  for (const [sprite, { count }, offset] of gas.tables()) copyGas(sprite, count, offset);

  const stars = world.query(Sprite, Star).select(R(Sprite));
  const copy = collect('stars', stars.length, [
    'key',
    'position',
    'size',
    'age',
    'birthRadius',
    'drift',
  ]);
  // A share per star followed by the parent row and four orbital elements per orbit.
  // Keep the galaxy's rows intact for playback, gas lighting and the exterior view.
  const start = cursor;
  cursor += stars.length;
  data.fill(0, start, cursor);
  const starts: number[] = [];
  for (const [sprite, { id, count }, offset] of stars.tables()) {
    copy(sprite, count, offset);
    starts[id] = offset;
  }
  let nuclearMass = 0;
  const settled = world.query(Star, Sprite, NuclearOrbit, Mass);
  settled.select(R(Sprite, NuclearOrbit, Mass), Row).each((sprite, orbit, mass, row) => {
    const particle = starts[row.table.id] + row.index;
    // Taper the outer half of the nuclear disk. Keep the youngest stars with
    // their birth clouds until the last H II regions fade at 10 Myr.
    const r = Math.hypot(orbit.x, orbit.y, orbit.z);
    const edge = Math.min(1, Math.max(0, (0.3 - r) / 0.15));
    const share = edge * edge * (3 - 2 * edge);
    const age = Math.min(1, Math.max(0, (sprite.age - 10) / 30));
    nuclearMass += mass.value * share * age * age * (3 - 2 * age);
    data[start + particle] = share;
    data[cursor++] = particle;
    data[cursor++] = orbit.x;
    data[cursor++] = orbit.y;
    data[cursor++] = orbit.z;
    data[cursor++] = orbit.omega;
  });
  const nucleus = data.subarray(start, cursor);

  const darkMatter = world.query(Sprite, DarkMatter).select(R(Sprite));
  if (visible && darkMatter.length) {
    const copyHalo = collect('darkMatter', darkMatter.length, ['key', 'position']);
    const masses = data.subarray(cursor, cursor + darkMatter.length);
    for (const [sprite, { id, count }, offset] of darkMatter.tables()) {
      copyHalo(sprite, count, offset);
      starts[id] = offset;
    }
    masses.fill(0);
    for (const [mass, { id, count }] of world
      .query(Sprite, DarkMatter, Mass)
      .select(R(Mass))
      .tables()) {
      masses.set(mass.value.subarray(0, count), starts[id]);
    }
    uploads.push({ layer: 'darkMatter', column: 'state', width: 1, values: masses });
  }

  const holes = world
    .query(BlackHole, Position)
    .toArray()
    .map((entity) => ({
      hole: entity.get(BlackHole)!,
      position: nucleusPosition(entity.get(Position)!, uploads),
    }));
  const flashes = world.query(Flash);
  const bursts = flashes.toArray().map((entity) => entity.get(Flash)!);
  flashes.destroyAll();

  return {
    uploads,
    gasEdited,
    flow: gasFlow(world, flow),
    ahead: Math.max(0, -world.get(Pace)!.owed),
    gas: gas.length,
    stars: stars.length,
    nucleus,
    nuclearMass,
    darkMatter: visible ? darkMatter.length : 0,
    time: world.get(Time)!,
    measurements: world.get(Measurements)!,
    holes,
    bursts,
  };
}

export function present(world: World, frame: Snapshot) {
  const renderer = world.get(WebGPURenderer)!;
  const { layers } = renderer;
  layers.gas.count = world.get(Playback)!.receive(frame);
  layers.stars.count = layers.nebulae.count = frame.stars;
  // These elements stay fixed between snapshots. Copy them before returning the buffer.
  renderer.nucleus = (frame.nucleus.length - frame.stars) / 5;
  renderer.nuclearMass = frame.nuclearMass;
  if (renderer.nucleus)
    renderer.device.queue.writeBuffer(layers.stars.columns.state, 0, frame.nucleus);
  layers.darkMatter.count = frame.darkMatter;
  world.set(Time, frame.time);
  world.set(Measurements, frame.measurements);
  for (const flash of frame.bursts) world.spawn(Flash(flash));

  // Keep the marker on the rendering side so it can ease toward every new position.
  const markers = world.query(BlackHole).toArray();
  for (const [i, { hole, position }] of frame.holes.entries()) {
    if (markers[i]) {
      markers[i].set(BlackHole, hole);
      markers[i].set(Position, position);
    } else world.spawn(BlackHole(hole), Position(position));
  }
  for (let i = frame.holes.length; i < markers.length; i++) markers[i].destroy();
}
