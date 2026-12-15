import { table } from '../../cooling/primordial';
import {
  hydrogenDensity,
  HYDROGEN_FRACTION,
  KILOPARSEC,
  PROTON_MASS,
  SOLAR_MASS,
  SOLAR_METALLICITY,
} from '../../units';

type Stop = [at: number, r: number, g: number, b: number];

// A false-color view of the gas by log temperature. The cooling gas is blue,
// the hot halo is muted amber and the hottest feedback bubbles are white.
const temperatures: Stop[] = [
  [4, 0.23, 0.47, 1],
  [4.6, 0.52, 0.77, 1],
  [5.5, 0.8, 0.85, 1],
  [6.3, 0.84, 0.57, 0.43],
  [7.3, 1, 0.53, 0.34],
  [8.5, 1.6, 1.4, 1],
];

// Star clusters by the log of their age in megayears: blue while their massive stars live, then
// yellow and red as only the long lived small stars remain. The colors are all equally bright, and
// how a cluster fades is up to its brightness
const ages: Stop[] = [
  [0, 0.83, 1, 1.48],
  [1.5, 0.9, 1.01, 1.2],
  [2.5, 1.05, 1, 0.89],
  [3.5, 1.34, 0.94, 0.6],
];

// One association spans several H II regions. With the fading edges, the bright
// cores span tens of parsecs, guided by the PHANGS Hα catalogue (Barnes et al. 2025).
export const NEBULA_DIAMETER = 0.18; // kpc

/** A shader function that blends between color stops and holds the first and last beyond them. */
function ramp(name: string, stops: Stop[]) {
  const color = ([, r, g, b]: Stop) => `vec3f(${r}, ${g}, ${b})`;
  const blends = stops.slice(1).map((stop, i) => {
    const from = stops[i][0];
    return `color = mix(color, ${color(stop)}, clamp((at - ${from}) / ${stop[0] - from}, 0.0, 1.0));`;
  });
  return /* wgsl */ `
  fn ${name}(at: f32) -> vec3f {
    var color = ${color(stops[0])};
    ${blends.join('\n    ')}
    return color;
  }`;
}

// Hydrogen atoms per square centimeter in a solar mass per square kiloparsec
const atoms = (HYDROGEN_FRACTION * SOLAR_MASS) / PROTON_MASS / (KILOPARSEC * 100) ** 2;

/**
 * Lights each gas particle from its physical state. Its light is spread over its kernel. Denser
 * gas shines more brightly and a larger projected area dilutes both the glow and the dust column.
 *
 * Gas also holds dust, which dims the starlight that passes through it. The Milky Way's gas dims
 * visible light by a magnitude for every 1.87 × 10^21 hydrogen atoms per square centimeter in the
 * way, Bohlin et al. 1978. Hot gas wears dust away, so it lasts below 10^5 K and is gone by
 * 10^6, Draine & Salpeter 1979.
 *
 * The gas that holds dust is gathered into clouds far smaller than a particle, each about 170
 * solar masses per square parsec through, Solomon et al. 1987. A cloud blocks no more than the
 * light that meets it however much dust it holds, so clouds of optical depth τ dim only
 * (1 - e^-τ) / τ as much as their dust would if spread evenly, Natta & Panagia 1984. The gas is
 * given the optical depth its clouds have when scattered over a square as wide as its kernel.
 */
const gasCode = /* wgsl */ `
  struct Shading { count: u32 };
  @group(0) @binding(0) var<uniform> shading: Shading;
  // Mass density, internal energy per unit mass, metal mass fraction and mass of each particle
  @group(0) @binding(1) var<storage, read> states: array<f32>;
  @group(0) @binding(2) var<storage, read> sizes: array<f32>;
  @group(0) @binding(3) var<storage, read> fades: array<f32>;
  // The simulation's table of log temperature by hydrogen density and internal energy
  @group(0) @binding(4) var<storage, read> heats: array<f32>;
  @group(0) @binding(5) var<storage, read_write> lights: array<f32>;
  @group(0) @binding(6) var<storage, read_write> dusts: array<f32>;

  ${ramp('gasColor', temperatures)}

  // The log of the temperature in kelvin, read from the table as the simulation reads it
  fn heatOf(hydrogen: f32, energy: f32) -> f32 {
    let densities = ${table.density.count}u;
    let energies = ${table.energy.count}u;
    let x = clamp((log(hydrogen) / log(10.0) - (${table.density.from})) / ${table.density.step}, 0.0, f32(densities - 1u));
    let y = clamp((log(energy) / log(10.0) - (${table.energy.from})) / ${table.energy.step}, 0.0, f32(energies - 1u));
    let row = min(u32(x), densities - 2u);
    let column = min(u32(y), energies - 2u);
    let a = row * energies + column;
    let b = a + energies;
    let dy = y - f32(column);
    return mix(mix(heats[a], heats[a + 1u], dy), mix(heats[b], heats[b + 1u], dy), x - f32(row));
  }

  @compute @workgroup_size(64)
  fn shadeGas(@builtin(global_invocation_id) id: vec3u) {
    let row = id.x;
    if (row >= shading.count) { return; }
    let hydrogen = states[4u * row] * ${hydrogenDensity(1)};
    let heat = heatOf(hydrogen, states[4u * row + 1u]);
    let area = sizes[row] * sizes[row];
    // Gas that has turned into stars lingers a moment and fades
    let fade = fades[row];
    // Optically thin emission scales roughly as density squared, so a particle
    // of fixed mass shines in proportion to its density. Soften the transition
    // to the unresolved cold phase and leave a trace of the diffuse halo.
    let glow = 0.27 + 0.73 * hydrogen / (hydrogen + 0.1);
    let light = gasColor(heat) * (fade * 0.48 * glow / area);
    lights[3u * row] = light.r;
    lights[3u * row + 1u] = light.g;
    lights[3u * row + 2u] = light.b;
    // Approximate Rémy-Ruyer et al. 2014, Table 1, locally. Dust per gas mass
    // falls roughly as Z³ below a quarter solar and as Z above it. Use total
    // metals relative to solar (Asplund et al. 2009) as a proxy for O/H.
    let solar = states[4u * row + 2u] / ${SOLAR_METALLICITY};
    let dustRatio = solar * pow(min(4.0 * solar, 1.0), 2.0);
    let cloud = ${(atoms / 1.87e21 / 1.086) * 1.7e8} * dustRatio * clamp(6.0 - heat, 0.0, 1.0);
    // 1 - e^-τ, by its series where single precision would round the difference away
    let blocked = select(1.0 - exp(-cloud), cloud * (1.0 - 0.5 * cloud), cloud < 1e-3);
    dusts[row] = fade * blocked * states[4u * row + 3u] / (1.7e8 * area);
  }
`;

/**
 * Lights each star cluster from its age in megayears. The stellar population fades as its massive
 * stars die, Bruzual & Charlot 2003. Its intrinsic light uses a fixed reference diameter, and the
 * layer divides it between the visible samples. A young cluster also lights the gas around it.
 */
const starCode = /* wgsl */ `
  struct Shading { count: u32 };
  @group(0) @binding(0) var<uniform> shading: Shading;
  @group(0) @binding(1) var<storage, read> ages: array<f32>;
  @group(0) @binding(2) var<storage, read_write> lights: array<f32>;
  @group(0) @binding(3) var<storage, read_write> glows: array<f32>;

  ${ramp('starColor', ages)}

  @compute @workgroup_size(64)
  fn shadeStars(@builtin(global_invocation_id) id: vec3u) {
    let row = id.x;
    if (row >= shading.count) { return; }
    let age = ages[row];
    let fading = 1.5 * min(1.0, pow(max(age, 1e-3) / 3.0, -0.8));
    let light = starColor(log(max(age, 1.0)) / log(10.0)) * fading;
    lights[3u * row] = light.r;
    lights[3u * row + 1u] = light.g;
    lights[3u * row + 2u] = light.b;
    // Hα fades steeply after the first few Myr and is gone by ten (Starburst99, Barnes et al.
    // 2021, Fig. 7). Let it emerge as each young population clears its dust.
    let late = age / 3.5;
    let ionizing = max(1.0 - age * age / 100.0, 0.0) / (1.0 + late * late * late * late * late);
    let visible = min(age / 2.0, 1.0);
    // Four associations have the same area as one with twice the diameter.
    let glow = vec3f(1.0, 0.19, 0.34) * (0.5 * visible * visible * (3.0 - 2.0 * visible) * ionizing);
    glows[3u * row] = glow.r;
    glows[3u * row + 1u] = glow.g;
    glows[3u * row + 2u] = glow.b;
  }
`;

/**
 * Meters how bright a layer's particles typically are. Each run sums a block of particles: the
 * light each shows over its area, and that light weighted by its own brightness. A particle counts
 * no brighter than most, and a star counts by how far it has emerged from its cloud.
 */
const meterCode = /* wgsl */ `
  // Size is what every particle of the layer measures across, or zero where each has its own.
  // Clearing is how many megayears a star takes to emerge, or zero where nothing hides the light
  struct Meter { count: u32, size: f32, most: f32, clearing: f32 };
  @group(0) @binding(0) var<uniform> meter: Meter;
  @group(0) @binding(1) var<storage, read> lights: array<f32>;
  @group(0) @binding(2) var<storage, read> sizes: array<f32>;
  @group(0) @binding(3) var<storage, read> ages: array<f32>;
  @group(0) @binding(4) var<storage, read_write> sums: array<vec2f>;

  @compute @workgroup_size(1)
  fn meterLight(@builtin(global_invocation_id) id: vec3u) {
    var sum = vec2f(0.0);
    for (var row = id.x * BLOCK; row < min((id.x + 1u) * BLOCK, meter.count); row++) {
      let light = vec3f(lights[3u * row], lights[3u * row + 1u], lights[3u * row + 2u]);
      let shown = min(dot(light, vec3f(0.2126, 0.7152, 0.0722)), meter.most);
      if (shown <= 0.0) { continue; }
      var area = sizes[row] * sizes[row];
      if (meter.size > 0.0) { area = meter.size * meter.size; }
      if (meter.clearing > 0.0) {
        let t = min(ages[row] / meter.clearing, 1.0);
        area *= t * t * (3.0 - 2.0 * t);
      }
      sum += vec2f(shown, shown * shown) * area;
    }
    sums[id.x] = sum;
  }
`;

type Columns = Record<'light' | 'size' | 'age', GPUBuffer>;
type Inputs = {
  gas: Columns & Record<'state' | 'fade' | 'dust', GPUBuffer>;
  stars: Columns;
  nebulae: Columns;
  // How many particles a layer can hold
  capacity: number;
};

/**
 * The work the GPU does on particles before they are drawn. The simulation sends gas and stars as
 * they are, and this gives them the light and dust the layers draw. It also meters the light of
 * everything that shines for the exposure.
 */
export function createShading(device: GPUDevice, { gas, stars, nebulae, capacity }: Inputs) {
  function kernel(module: GPUShaderModule, buffers: GPUBufferBinding[]) {
    const pipeline = device.createComputePipeline({ layout: 'auto', compute: { module } });
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: buffers.map((resource, binding) => ({ binding, resource })),
    });
    return (pass: GPUComputePassEncoder, groups: number) => {
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(groups);
    };
  }
  /** What a kernel is told: how many particles to work on, then whatever else it reads. */
  function uniform(values = new Uint32Array(4)) {
    const buffer = device.createBuffer({
      size: values.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(buffer, 0, values);
    return {
      buffer,
      count: (count: number) => {
        if (values[0] === count) return;
        values[0] = count;
        device.queue.writeBuffer(buffer, 0, values);
      },
    };
  }

  const heats = device.createBuffer({
    size: table.temperature.length * 4,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(heats, 0, new Float32Array(table.temperature));
  const gasCount = uniform();
  const shadeGas = kernel(device.createShaderModule({ code: gasCode }), [
    { buffer: gasCount.buffer },
    { buffer: gas.state },
    { buffer: gas.size },
    { buffer: gas.fade },
    { buffer: heats },
    { buffer: gas.light },
    { buffer: gas.dust },
  ]);
  const starCount = uniform();
  const shadeStars = kernel(device.createShaderModule({ code: starCode }), [
    { buffer: starCount.buffer },
    { buffer: stars.age },
    { buffer: stars.light },
    { buffer: nebulae.light },
  ]);

  // A storage binding starts on a multiple of 256 bytes, so each layer's sums get that many
  const block = 256;
  const blocks = Math.ceil(capacity / block);
  const span = Math.ceil((blocks * 8) / 256) * 256;
  const sums = device.createBuffer({
    size: 3 * span,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const readout = device.createBuffer({
    size: 3 * span,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });
  const meterModule = device.createShaderModule({ code: `const BLOCK = ${block}u;${meterCode}` });
  // A gas particle counts no brighter than 0.135, so a few dense clouds don't set the exposure.
  // A star takes four megayears to emerge and is metered at a fixed reference diameter. Four
  // associations have the same area as one nebula with twice the diameter
  const meters = (
    [
      [gas, 0, 0.135, 0],
      [stars, 0.15, 3e38, 4],
      [nebulae, 2 * NEBULA_DIAMETER, 3e38, 0],
    ] as const
  ).map(([layer, size, most, clearing], i) => {
    const values = new Uint32Array(4);
    new Float32Array(values.buffer).set([size, most, clearing], 1);
    const told = uniform(values);
    const run = kernel(meterModule, [
      { buffer: told.buffer },
      { buffer: layer.light },
      { buffer: layer.size },
      { buffer: layer.age },
      { buffer: sums, offset: i * span, size: span },
    ]);
    return { run, count: told.count };
  });
  let reading = false;

  return {
    /** Lights the gas and the stars. Everything that reads their light or dust comes after. */
    shade(encoder: GPUCommandEncoder, gasses: number, clusters: number) {
      if (gasses + clusters === 0) return;
      gasCount.count(gasses);
      starCount.count(clusters);
      const pass = encoder.beginComputePass();
      if (gasses) shadeGas(pass, Math.ceil(gasses / 64));
      if (clusters) shadeStars(pass, Math.ceil(clusters / 64));
      pass.end();
    },

    /**
     * Meters the layers once they hold this frame's light, unless the last reading is still on
     * its way back. Returns what to call once the frame is submitted, which hands over how bright
     * what shines typically is per area, the average of each particle's brightness weighted by
     * the light it sends. It belongs to the galaxy, not the view, so it stays the same as the
     * camera moves.
     */
    meter(encoder: GPUCommandEncoder, gasses: number, clusters: number) {
      if (reading) return;
      reading = true;
      const pass = encoder.beginComputePass();
      for (const [i, count] of [gasses, clusters, clusters].entries()) {
        meters[i].count(count);
        meters[i].run(pass, blocks);
      }
      pass.end();
      encoder.copyBufferToBuffer(sums, 0, readout, 0, 3 * span);
      return async (done: (typical: number) => void) => {
        await readout.mapAsync(GPUMapMode.READ);
        const values = new Float32Array(readout.getMappedRange());
        let light = 0;
        let weighted = 0;
        for (let layer = 0; layer < 3; layer++) {
          for (let i = 0; i < blocks; i++) {
            light += values[(layer * span) / 4 + 2 * i];
            weighted += values[(layer * span) / 4 + 2 * i + 1];
          }
        }
        readout.unmap();
        reading = false;
        done(light > 0 ? weighted / light : 0);
      };
    },
  };
}
