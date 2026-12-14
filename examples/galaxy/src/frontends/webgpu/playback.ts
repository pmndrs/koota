import type { Snapshot } from './snapshot';

type Upload = Snapshot['uploads'][number];
type Column = Upload & { target: Float32Array<ArrayBuffer> };

/** A body swapped into a vacated row keeps moving from its own last position. */
function align(columns: Column[], count: number) {
  const keys = columns.find((c) => c.column === 'key');
  if (!keys) return 0;
  const previous = keys.values.length;
  // Skip the lookup entirely while the order holds. Most steps only move particles.
  let first = 0;
  while (first < count && first < previous && keys.values[first] === keys.target[first]) first++;
  if (first === previous && previous === count) return count;

  const moved = new Map<number, number>();
  const changed: number[] = [];
  if (previous) {
    for (let i = first; i < Math.max(previous, count); i++) {
      if (i < previous && i < count && keys.values[i] === keys.target[i]) continue;
      if (i < previous) moved.set(keys.values[i], i);
      if (i < count) changed.push(i);
    }
  }
  const sources = changed.map((row) => {
    const key = keys.target[row];
    const source = moved.get(key);
    moved.delete(key);
    return source;
  });
  // The gas layer only shrinks. Fade clouds in the vacated rows when they
  // form stars or fall into the black hole.
  if (keys.layer === 'gas' && moved.size) {
    const light = columns.find((c) => c.column === 'light')!.values;
    const dust = columns.find((c) => c.column === 'dust')!.values;
    for (const source of moved.values()) {
      if (light[3 * source] < 1e-5 && dust[source] < 1e-5) continue;
      for (const { column, target, values, width } of columns) {
        if (column === 'light' || column === 'dust')
          target.fill(0, count * width, (count + 1) * width);
        else target.set(values.subarray(source * width, (source + 1) * width), count * width);
      }
      changed.push(count++);
      sources.push(source);
    }
  }
  // Save only rows that move so swaps cannot overwrite another particle's starting point.
  const saved = new Float32Array(changed.length * 3);
  for (const column of columns) {
    const { width, values, target } = column;
    const length = count * width;
    if (length !== values.length) column.values = new Float32Array(values.buffer, 0, length);
    if (column === keys || !previous) {
      column.values.set(target.subarray(0, length));
      continue;
    }
    for (let i = 0; i < changed.length; i++) {
      const row = changed[i];
      const from = sources[i];
      for (let j = 0; j < width; j++) {
        saved[i * width + j] =
          from === undefined ? target[row * width + j] : values[from * width + j];
      }
    }
    for (let i = 0; i < changed.length; i++) {
      for (let j = 0; j < width; j++) column.values[changed[i] * width + j] = saved[i * width + j];
    }
  }
  return count;
}

/** The simulation reuses its transfer buffer, so keep the displayed and target columns here.
 * New snapshots start from the last displayed values even when the step length changes.
 */
export function createPlayback() {
  const layers: Record<'gas' | 'stars' | 'darkMatter', Column[]> = {
    gas: [],
    stars: [],
    darkMatter: [],
  };
  let ahead = 0;
  let delay = 0;
  let elapsed = -1;
  let dirty = false;

  function receive(frame: Snapshot) {
    for (const upload of frame.uploads) {
      const { layer, column, values } = upload;
      const group = layers[layer === 'nebulae' ? 'stars' : layer];
      let track = group.find((c) => c.layer === layer && c.column === column);
      if (!track) {
        track = { ...upload, values: new Float32Array(0), target: new Float32Array(0) };
        group.push(track);
      }
      if (track.target.length < values.length) {
        const capacity = Math.max(values.length, track.target.length * 2);
        const shown = new Float32Array(capacity);
        shown.set(track.values);
        track.values = shown.subarray(0, track.values.length);
        track.target = new Float32Array(capacity);
      }
      track.target.set(values);
    }
    const clouds = align(layers.gas, frame.gas);
    align(layers.stars, frame.stars);
    align(layers.darkMatter, frame.darkMatter);
    // The solver can run a full step ahead. Allow a few display frames for the worker
    // round trip, including when several short steps arrive together.
    if (frame.time.elapsed !== elapsed) {
      ahead = frame.ahead;
      delay = 0.06;
      elapsed = frame.time.elapsed;
    }
    dirty = true;
    return clouds;
  }

  function advance(seconds: number, speed: number, upload: (column: Upload) => void) {
    if (!dirty && (!speed || (!ahead && !delay))) return;
    const dt = speed > 0 ? seconds : 0;
    const travel = speed > 0 ? ahead / speed : 0;
    const blend = dt > 0 ? Math.min(dt / (travel + delay), 1) : 0;
    for (const group of Object.values(layers)) {
      for (const track of group) {
        const { column, values, target } = track;
        if (!values.length) continue;
        if (column === 'key') {
          if (!dirty) continue;
        } else if (blend === 1) {
          values.set(target.subarray(0, values.length));
        } else {
          for (let i = 0; i < values.length; i++) values[i] += (target[i] - values[i]) * blend;
        }
        upload(track);
      }
    }
    ahead = Math.max(0, ahead - dt * speed);
    delay = Math.max(0, delay - Math.max(0, dt - travel));
    dirty = false;
  }

  return { receive, advance };
}
