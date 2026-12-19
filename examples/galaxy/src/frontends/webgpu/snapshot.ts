import { R, type ReadonlyColumns, Row, type TraitRecord, type World } from 'koota';
import { shouldReposition } from '../../black-holes/sinking';
import { BlackHole } from '../../black-holes/traits';
import { Mass, Position } from '../../bodies/traits';
import { Gas } from '../../gas/traits';
import { SOFTENING } from '../../gravity/config';
import { DarkMatter } from '../../halo/traits';
import { Measurements } from '../../measurements/traits';
import { NuclearMember } from '../../nucleus/traits';
import { Star } from '../../stars/traits';
import { Pace, Time } from '../../time/traits';
import { gasFlow } from './gas-flow';
import type { Renderer } from './renderer';
import { placeDarkMatter, placeLuminous } from './sprites';
import { Flash, Marker, OrbitCamera, Playback, Sprite, WebGPURenderer } from './traits';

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
      const width =
        field === 'state' || field === 'incident'
          ? 4
          : field === 'position' || field === 'drift'
            ? 3
            : 1;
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
  const copyGas = collect('gas', gas.length, [
    'key',
    'position',
    'size',
    'state',
    'drift',
    'incident',
  ]);
  for (const [sprite, { count }, offset] of gas.tables()) copyGas(sprite, count, offset);

  // Match each table's masses to its sprite rows even when the queries visit them in a different order.
  const starts: number[] = [];
  function copyMass(kind: typeof Star | typeof DarkMatter, target: Float32Array) {
    target.fill(0);
    for (const [mass, { id, count }] of world.query(Sprite, kind, Mass).select(R(Mass)).tables()) {
      target.set(mass.value.subarray(0, count), starts[id]);
    }
  }

  const stars = world.query(Sprite, Star).select(R(Sprite));
  const copy = collect('stars', stars.length, [
    'key',
    'position',
    'size',
    'age',
    'birthRadius',
    'drift',
  ]);
  // Current mass and instantaneous membership. Playback resolves the light of each population.
  const start = cursor;
  cursor += 2 * stars.length;
  data.fill(0, start + stars.length, cursor);
  for (const [sprite, { id, count }, offset] of stars.tables()) {
    copy(sprite, count, offset);
    starts[id] = offset;
  }
  copyMass(Star, data.subarray(start, start + stars.length));
  world
    .query(Star, Sprite, Mass, NuclearMember)
    .select(Row)
    .each((row) => {
      const particle = starts[row.table.id] + row.index;
      data[start + stars.length + particle] = 1;
    });
  const stellarState = data.subarray(start, cursor);
  const bodies = world.query(BlackHole, Position);
  const holes = bodies.toArray().map((entity) => {
    const hole = entity.get(BlackHole)!;
    const at = entity.get(Position)!;
    // Only the lone seed jumps to neighboring gas. Smoothing pairs would hide their separation.
    return {
      hole,
      position: shouldReposition(hole, bodies.length) ? nucleusPosition(at, uploads) : at,
    };
  });

  const darkMatter = world.query(Sprite, DarkMatter).select(R(Sprite));
  if (visible && darkMatter.length) {
    const copyHalo = collect('darkMatter', darkMatter.length, ['key', 'position']);
    const masses = data.subarray(cursor, cursor + darkMatter.length);
    for (const [sprite, { id, count }, offset] of darkMatter.tables()) {
      copyHalo(sprite, count, offset);
      starts[id] = offset;
    }
    copyMass(DarkMatter, masses);
    uploads.push({ layer: 'darkMatter', column: 'state', width: 1, values: masses });
  }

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
    stellarState,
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
  if (!frame.stars) renderer.nearbyStars = 0;
  layers.darkMatter.count = frame.darkMatter;
  world.set(Time, frame.time);
  world.set(Measurements, frame.measurements);
  for (const flash of frame.bursts) world.spawn(Flash(flash));

  // Table order can change when a neighbor merges. Keep each marker with its own hole.
  const markers = new Map(
    world
      .query(BlackHole)
      .toArray()
      .map((e) => [e.get(BlackHole)!.id, e])
  );
  const firstCompanion = markers.size === 1 && frame.holes.length > 1;
  const camera = world.get(OrbitCamera);
  for (const { hole, position } of frame.holes) {
    const body = markers.get(hole.id);
    if (body) {
      const merged = body.get(BlackHole)!.mergedIds.length !== hole.mergedIds.length;
      if (frame.gasEdited && body.has(Marker)) body.get(Marker)!.lens.time = -1;
      if (body.has(Marker) && (merged || firstCompanion)) {
        body.set(Marker, { position: [position.x, position.y, position.z], velocity: [0, 0, 0] });
      }
      body.set(BlackHole, hole);
      body.set(Position, position);
      markers.delete(hole.id);
    } else world.spawn(BlackHole(hole), Position(position));
  }
  for (const entity of markers.values()) entity.destroy();
  if (camera && markers.has(camera.focusId)) {
    const remnant = frame.holes.find(({ hole }) => hole.mergedIds.includes(camera.focusId));
    camera.focusId = remnant?.hole.id ?? 1;
  }
}
