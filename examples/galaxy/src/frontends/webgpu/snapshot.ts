import { R, type ReadonlyColumns, type TraitRecord, type World } from 'koota';
import { BlackHole } from '../../black-holes/traits';
import { Mass, Position } from '../../bodies/traits';
import { DarkMatter } from '../../dark-matter/traits';
import { Gas } from '../../gas/traits';
import { SOFTENING } from '../../gravity/config';
import { Star } from '../../stars/traits';
import { Pace, Time } from '../../time/traits';
import { gasFlow } from './gas-flow';
import type { Renderer } from './renderer';
import { shadeDarkMatter, shadeLuminous } from './sprites';
import { Brightness, Flash, Frame, Playback, Sprite, WebGPURenderer } from './traits';

type Upload = {
  layer: keyof Renderer['layers'];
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
  flow?: Float32Array<ArrayBuffer>
) {
  shadeLuminous(world);
  if (visible) shadeDarkMatter(world);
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
        field === 'position' || field === 'light' || field === 'drift' || field === 'nebula' ? 3 : 1;
      const values = data.subarray(cursor, cursor + length * width);
      cursor += length * width;
      if (length) {
        if (field === 'nebula') uploads.push({ layer: 'nebulae', column: 'light', width, values });
        else uploads.push({ layer, column: field, width, values });
      }
      return { field, width, values };
    });
    return (
      sprite: ReadonlyColumns<typeof Sprite>,
      { count, offset }: { count: number; offset: number }
    ) => {
      for (const { field, width, values } of columns) {
        values.set(sprite[field].subarray(0, count * width), offset * width);
      }
    };
  }

  const gas = world.query(Sprite, Gas).select(R(Sprite));
  gas.eachTable(collect('gas', gas.length, ['key', 'position', 'light', 'size', 'dust', 'drift']));

  const stars = world.query(Sprite, Star).select(R(Sprite));
  stars.eachTable(
    collect('stars', stars.length, [
      'key',
      'position',
      'light',
      'size',
      'age',
      'birthRadius',
      'drift',
      'nebula',
    ])
  );

  const darkMatter = world.query(Sprite, DarkMatter).select(R(Sprite));
  if (visible) {
    darkMatter.eachTable(
      collect('darkMatter', darkMatter.length, ['key', 'position', 'light', 'size'])
    );
  }

  let stellarMass = 0;
  world
    .query(Mass, Star)
    .select(R(Mass))
    .each(({ value }) => {
      stellarMass += value;
    });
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
    flow: gasFlow(world, flow),
    ahead: Math.max(0, -world.get(Pace)!.owed),
    gas: gas.length,
    stars: stars.length,
    darkMatter: visible ? darkMatter.length : 0,
    time: world.get(Time)!,
    brightness: world.get(Brightness)!,
    stellarMass,
    holes,
    bursts,
  };
}

export function present(world: World, frame: Snapshot) {
  const { layers } = world.get(WebGPURenderer)!;
  layers.gas.count = world.get(Playback)!.receive(frame);
  layers.stars.count = layers.nebulae.count = frame.stars;
  layers.darkMatter.count = frame.darkMatter;
  world.set(Time, frame.time);
  world.set(Brightness, frame.brightness);
  world.set(Frame, { stellarMass: frame.stellarMass });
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
