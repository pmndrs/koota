import { NUCLEAR_RADIUS } from '../../nucleus/traits';
import { FLOW_LENGTH } from './gas-flow';
import type { Snapshot } from './snapshot';

type Upload = Snapshot['uploads'][number];
type Column = Upload & { target: Float32Array<ArrayBuffer> };

/** A body swapped into a vacated row keeps moving from its own last position. */
function align(columns: Column[], count: number, stars?: Column[], previousGas = 0) {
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
  // Reuse vacated rows for the last wisps of
  // the parent cloud while the young stars inside it become visible.
  if (stars && moved.size) {
    const clusters = stars.find((c) => c.column === 'key');
    const age = stars.find((c) => c.column === 'age');
    const position = stars.find((c) => c.column === 'position');
    const origin = columns.find((c) => c.column === 'position')!.values;
    const fade = columns.find((c) => c.column === 'fade')!.values;
    for (const [key, source] of moved) {
      if (fade[source] < 1e-3) continue;
      // New clusters append to the stellar table. Gas swallowed by a black
      // hole has no matching star and fades in place over one snapshot.
      const star = clusters?.values.lastIndexOf(key) ?? -1;
      let keep = 0;
      if (star >= 0 && age && position && age.target[star] < 2) {
        // Only live gas rows start a transition. The rows after them are
        // already clearing and continue from their displayed age.
        if (source < previousGas) {
          age.values[star] = 0;
          position.values.set(origin.subarray(3 * source, 3 * source + 3), 3 * star);
        }
        // Apply only the change since the displayed age. A cubic falloff clears
        // even optically thick gas gently over the first two Myr.
        keep = ((2 - age.target[star]) / (2 - age.values[star])) ** 3;
      }
      for (const { column, target, values, width } of columns) {
        if (column === 'position' && keep && position) {
          target.set(position.target.subarray(3 * star, 3 * star + 3), 3 * count);
        } else {
          const scale = column === 'fade' ? keep : 1;
          for (let j = 0; j < width; j++)
            target[count * width + j] = values[source * width + j] * scale;
        }
      }
      changed.push(count++);
      sources.push(source);
    }
  }
  // Save only rows that move so swaps cannot overwrite another particle's starting point. The
  // widest column holds four numbers a row
  const saved = new Float32Array(changed.length * 4);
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
  let displayed = 0;
  const flow = new Float32Array(FLOW_LENGTH);
  const targetFlow = new Float32Array(FLOW_LENGTH);
  let previousGas = 0;
  let dirty = false;
  let populations = new Float32Array(0);
  let resolving = false;
  const focus = [0, 0, 0];
  // Gas is shown in full while it lasts. Only the wisps that outlive it fade
  let full = new Float32Array(0);

  function receive(frame: Snapshot) {
    if (elapsed < 0 || frame.gasEdited) flow.set(frame.flow);
    targetFlow.set(frame.flow);
    if (full.length < frame.gas) full = new Float32Array(frame.gas).fill(1);
    const fade: Upload = {
      layer: 'gas',
      column: 'fade',
      width: 1,
      values: full.subarray(0, frame.gas),
    };
    const uploads = [...frame.uploads];
    if (frame.gas) uploads.push(fade);
    if (frame.stars) {
      // Mass, bound light, local detail and the list of nearby rows share one GPU buffer.
      if (populations.length < 4 * frame.stars)
        populations = new Float32Array(Math.max(4 * frame.stars, populations.length * 2));
      populations.set(frame.stellarState.subarray(0, frame.stars));
      uploads.push({
        layer: 'stars',
        column: 'state',
        width: 1,
        values: frame.stellarState.subarray(frame.stars),
      });
    }
    for (const upload of uploads) {
      const { layer, column, values } = upload;
      const group = layers[layer];
      let track = group.find((c) => c.column === column);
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
    align(layers.stars, frame.stars);
    // Removed particles vanish immediately. Only natural losses leave fading clouds.
    const clouds = align(
      layers.gas,
      frame.gas,
      frame.gasEdited ? undefined : layers.stars,
      previousGas
    );
    previousGas = frame.gas;
    if (frame.gasEdited) {
      const light = layers.gas.find((c) => c.column === 'incident');
      if (light) light.values.set(light.target.subarray(0, light.values.length));
    }
    align(layers.darkMatter, frame.darkMatter);
    // The solver can run a full step ahead and starts the next step only once the clock catches
    // up. Trail the clock by longer than the solver takes when every body's step ends at once,
    // so the next snapshot arrives before this one runs out.
    if (frame.time.elapsed !== elapsed) {
      ahead = frame.ahead;
      delay = 0.2;
      elapsed = frame.time.elapsed;
    }
    dirty = true;
    return clouds;
  }

  // Resolve the neighborhood before a star enters the binding search. Only
  // the dithered light follows membership, over one second of running playback.
  function resolveNucleus(dt: number, upload: (column: Upload) => void) {
    resolving = false;
    const state = layers.stars.find((c) => c.column === 'state');
    if (!state || !state.values.length) return;
    const positions = layers.stars.find((c) => c.column === 'position')!.values;
    const { values, target } = state;
    const count = values.length;
    const inner2 = NUCLEAR_RADIUS ** 2;
    const outer2 = (2 * NUCLEAR_RADIUS) ** 2;
    let end = 3 * count;
    for (let i = 0; i < count; i++) {
      const direction = target[i] ? 1 : -1;
      values[i] = Math.max(0, Math.min(1, values[i] + direction * dt));
      const t = values[i];
      if (t !== target[i]) resolving = true;
      populations[count + i] = t * t * (3 - 2 * t);
      const dx = positions[3 * i] - focus[0];
      const dy = positions[3 * i + 1] - focus[1];
      const dz = positions[3 * i + 2] - focus[2];
      const r2 = dx * dx + dy * dy + dz * dz;
      const near = Math.max(0, Math.min(1, (outer2 - r2) / (outer2 - inner2)));
      populations[2 * count + i] = near * near * (3 - 2 * near);
      if (near > 0) populations[end++] = i;
    }
    upload({ layer: 'stars', column: 'state', width: 1, values: populations.subarray(0, end) });
  }

  // Keep the halo, its clock in Myr and the visible particles on the same step.
  function advance(
    seconds: number,
    speed: number,
    upload: (column: Upload) => void,
    uploadVolume?: (field: Float32Array, positions?: Float32Array, ages?: Float32Array) => void,
    target: ArrayLike<number> = focus
  ) {
    const dt = speed > 0 ? seconds : 0;
    // A paused camera can pan to another nucleus while the stars stand still.
    const moved = focus.some((value, axis) => value !== target[axis]);
    if (moved) for (let i = 0; i < 3; i++) focus[i] = target[i];
    if (!dirty && (!speed || (!ahead && !delay))) {
      if (moved || (resolving && dt > 0)) resolveNucleus(dt, upload);
      return displayed;
    }
    const travel = speed > 0 ? ahead / speed : 0;
    const blend = dt > 0 ? Math.min(dt / (travel + delay), 1) : 0;
    displayed += (elapsed - displayed) * blend;
    if (blend === 1) flow.set(targetFlow);
    else if (blend > 0) {
      for (let i = 0; i < flow.length; i++) flow[i] += (targetFlow[i] - flow[i]) * blend;
    }
    for (const group of Object.values(layers)) {
      for (const track of group) {
        const { column, values, target } = track;
        if (!values.length || (track.layer === 'stars' && column === 'state')) continue;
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
    resolveNucleus(dt, upload);
    uploadVolume?.(
      flow,
      layers.stars.find((c) => c.column === 'position')?.values,
      layers.stars.find((c) => c.column === 'age')?.values
    );
    ahead = Math.max(0, ahead - dt * speed);
    delay = Math.max(0, delay - Math.max(0, dt - travel));
    dirty = false;
    return displayed;
  }

  return { receive, advance };
}
