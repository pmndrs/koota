import { R, type World } from 'koota';
import { BlackHole } from '../../black-holes/traits';
import { Mass, Position } from '../../bodies/traits';
import { DarkMatter } from '../../dark-matter/traits';
import { Gas } from '../../gas/traits';
import { Star } from '../../stars/traits';
import { Time } from '../../time/traits';
import type { Renderer } from './renderer';
import { shadeDarkMatter, shadeLuminous } from './sprites';
import { Brightness, Flash, Frame, Sprite, WebGPURenderer } from './traits';

type Upload = {
  layer: keyof Renderer['layers'];
  column: keyof Renderer['layers']['gas']['columns'];
  offset: number;
  values: Float32Array<ArrayBuffer>;
};

export type Snapshot = ReturnType<typeof snapshot>;

/**
 * Only the worker walks the galaxy. Copy live sprite rows into a single transferable buffer
 * that comes back after the GPU upload. A gas particle can turn into at most one star.
 */
export function snapshot(world: World, visible: boolean, data: Float32Array<ArrayBuffer>) {
  shadeLuminous(world);
  if (visible) shadeDarkMatter(world);
  const uploads: Upload[] = [];
  let cursor = 0;

  function write(
    layer: Upload['layer'],
    column: Upload['column'],
    offset: number,
    source: { subarray(start: number, end: number): ArrayLike<number> },
    length: number
  ) {
    const values = data.subarray(cursor, cursor + length);
    values.set(source.subarray(0, length));
    uploads.push({ layer, column, offset: offset * 4, values });
    cursor += length;
  }

  const gas = world.query(Sprite, Gas).select(R(Sprite));
  gas.eachTable(({ position, light, size, dust }, { count, offset }) => {
    write('gas', 'position', offset * 3, position, count * 3);
    write('gas', 'light', offset * 3, light, count * 3);
    write('gas', 'size', offset, size, count);
    write('gas', 'detail', offset, dust, count);
  });

  const stars = world.query(Sprite, Star).select(R(Sprite));
  stars.eachTable(({ position, light, size, key, drift, nebula }, { count, offset }) => {
    write('stars', 'position', offset * 3, position, count * 3);
    write('stars', 'light', offset * 3, light, count * 3);
    write('stars', 'size', offset, size, count);
    write('stars', 'detail', offset, key, count);
    write('stars', 'drift', offset * 3, drift, count * 3);
    write('nebulae', 'light', offset * 3, nebula, count * 3);
  });

  const darkMatter = world.query(Sprite, DarkMatter).select(R(Sprite));
  if (visible) {
    darkMatter.eachTable(({ position, light, size, key }, { count, offset }) => {
      write('darkMatter', 'position', offset * 3, position, count * 3);
      write('darkMatter', 'light', offset * 3, light, count * 3);
      write('darkMatter', 'size', offset, size, count);
      write('darkMatter', 'detail', offset, key, count);
    });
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
      position: entity.get(Position)!,
    }));
  const flashes = world.query(Flash);
  const bursts = flashes.toArray().map((entity) => entity.get(Flash)!);
  flashes.destroyAll();

  return {
    uploads,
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
  const { device, layers } = world.get(WebGPURenderer)!;
  for (const { layer, column, offset, values } of frame.uploads) {
    device.queue.writeBuffer(layers[layer].columns[column], offset, values);
  }
  layers.gas.count = frame.gas;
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
