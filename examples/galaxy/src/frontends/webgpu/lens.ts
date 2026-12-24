import { type Camera, viewPosition } from './camera';

// Display values follow one body for its entire lifetime, including time off camera.
export function createLens() {
  return {
    id: 0,
    x: 0,
    y: 0,
    z: 0,
    mass: 0,
    heat: 0,
    supply: 0,
    radius: 0,
    flux: 0,
    time: -1,
    phase: 0,
    rotation: 0,
    orbits: 0,
    diskRadius: 0,
    dustRadius: 0,
    spin: [0, 0, 0],
    pattern: [0, 0, 0, 0],
    axis: [0, 1, 0],
    thin: 0,
    radiation: [1, 0],
    bondiRadius: 0,
  };
}

export type Lens = ReturnType<typeof createLens>;

/** Put one emitter in the camera frame, including its own disk and inflow. */
export function placeLens(frameData: Float32Array, lens: Lens, camera: Camera) {
  const seen = viewPosition(camera, lens.x, lens.y, lens.z);
  const distance = Math.max(1e-15, Math.hypot(...seen));
  frameData.set([seen[0] / distance, seen[1] / distance, seen[2] / distance], 37);
  frameData[40] = lens.mass;
  frameData[41] = distance;
  // The inner disk can still glow after the incoming gas thins out.
  const pixels = (lens.radius * frameData[34]) / (distance * frameData[36]);
  const flux = lens.flux * Math.min(1, Math.max(0, (pixels - 6) / 24));
  const diskPixels =
    (Math.max(lens.diskRadius, 56 * lens.mass) * frameData[34]) / (distance * frameData[36]);
  const disk = distance > 3 * lens.mass && diskPixels > 0.1;
  const volume = lens.supply > 1e-4 && distance > 9 * lens.mass && (disk || flux > 0.001);
  frameData[44] = (disk || volume) && lens.heat > 1e-4 ? lens.heat : 0;
  frameData[46] = volume ? lens.supply : 0;
  frameData[47] = lens.radius;
  frameData.set(lens.spin, 48);
  frameData[51] = flux;
  frameData.set(lens.pattern, 52);
  frameData[56] = lens.phase;
  frameData[63] = lens.orbits;
  frameData[64] = lens.diskRadius;
  frameData[65] = lens.dustRadius;
  frameData[66] = lens.rotation;
  frameData.set(lens.axis, 72);
  frameData[75] = lens.thin;
  frameData[76] = lens.bondiRadius;
  frameData.set(lens.radiation, 82);
}

// Cover the projected sphere of incoming gas. When the eye is inside
// its depth range, any ray can hit the volume.
function bounds(frame: Float32Array, width: number, height: number) {
  const depth = -frame[39] * frame[41];
  const disk = 8 * Math.max(56 * frame[40], frame[64]);
  const reach = frame[51] > 0.001 ? Math.max(disk, frame[47]) : disk;
  if (depth + reach <= 0) return;
  if (depth <= reach) return { x: 0, y: 0, width, height };
  const scale = frame[34] / (2 * frame[36]);
  const extent = (scale * reach) / (depth - reach);
  const u = (frame[37] * frame[41]) / depth;
  const v = (-frame[38] * frame[41]) / depth;
  const cx = width / 2 + scale * u;
  const cy = height / 2 + scale * v;
  const dx = extent * (1 + Math.abs(u)) + 2;
  const dy = extent * (1 + Math.abs(v)) + 2;
  const x = Math.max(0, Math.floor(cx - dx));
  const y = Math.max(0, Math.floor(cy - dy));
  const right = Math.min(width, Math.ceil(cx + dx));
  const bottom = Math.min(height, Math.ceil(cy + dy));
  if (x < right && y < bottom) return { x, y, width: right - x, height: bottom - y };
}

/** Give each disk its own uniform while sharing the camera, gas and cloud textures.
 * The selected frame also draws the diffuse halo once across the whole screen.
 */
export function createDiskPasses(
  device: GPUDevice,
  layout: GPUBindGroupLayout,
  frame: Float32Array,
  primary: GPUBindGroup
) {
  function allocate() {
    const buffer = device.createBuffer({
      size: frame.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    const group = device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer } }] });
    return { group, buffer };
  }
  const scratch = new Float32Array(frame.length);
  const pool: ReturnType<typeof allocate>[] = [];
  return (camera: Camera, lenses: Lens[], selected: Lens, width: number, height: number) => {
    let used = 0;
    frame[80] = 0;
    frame[81] = 0;
    const disks = [];
    for (const lens of lenses) {
      const data = lens === selected ? frame : scratch;
      if (lens !== selected) {
        data.set(frame);
        data[59] = 0;
        placeLens(data, lens, camera);
      }
      const region = data[44] > 0 ? bounds(data, width, height) : undefined;
      if (region) {
        frame[80] = 1;
        // Adapt to the strongest visible disk, independent of the camera target.
        const proximity = Math.min(
          1,
          Math.max(0, (8 - Math.log(data[41] / Math.max(data[65], 56 * data[40]))) / 5)
        );
        const glare = data[44] * proximity * proximity * (3 - 2 * proximity);
        frame[81] = Math.max(frame[81], glare);
      }
      const area = data[59] > 0 ? { x: 0, y: 0, width, height } : region;
      if (!area) continue;
      // Only a disk that contributes pixels needs a uniform upload.
      let group = primary;
      if (lens !== selected) {
        const slot = (pool[used] ??= allocate());
        used++;
        group = slot.group;
        device.queue.writeBuffer(slot.buffer, 0, scratch);
      }
      disks.push({ group, area, distance: data[41] });
    }
    // Keep slots for disks that move offscreen until the number of holes falls.
    while (pool.length > Math.max(0, lenses.length - 1)) pool.pop()!.buffer.destroy();
    return disks.sort((a, b) => b.distance - a.distance);
  };
}
