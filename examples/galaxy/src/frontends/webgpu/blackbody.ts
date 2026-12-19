/** One lobe of the eye's response, a bell with a different width on each side of its peak. */
function lobe(wave: number, peak: number, below: number, above: number) {
  const t = (wave - peak) / (wave < peak ? below : above);
  return Math.exp(-0.5 * t * t);
}

/**
 * The color a screen shows for a spectrum given as power per nanometer, at full brightness. The
 * eye's three responses are the fits of Wyman, Sloan & Shirley 2013 to the CIE 1931 observer.
 * https://jcgt.org/published/0002/02/01/
 */
function shown(spectrum: (nm: number) => number) {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let nm = 380; nm <= 780; nm += 5) {
    const power = spectrum(nm);
    x +=
      power *
      (1.056 * lobe(nm, 599.8, 37.9, 31) +
        0.362 * lobe(nm, 442, 16, 26.7) -
        0.065 * lobe(nm, 501.1, 20.4, 26.2));
    y += power * (0.821 * lobe(nm, 568.8, 46.9, 40.5) + 0.286 * lobe(nm, 530.9, 16.3, 31.1));
    z += power * (1.217 * lobe(nm, 437, 11.8, 36) + 0.681 * lobe(nm, 459, 26, 13.8));
  }
  // A screen cannot show the deepest reds, so their missing blue is left at zero
  const linear = [
    3.2406 * x - 1.5372 * y - 0.4986 * z,
    -0.9689 * x + 1.8758 * y + 0.0415 * z,
    0.0557 * x - 0.204 * y + 1.057 * z,
  ].map((channel) => Math.max(channel, 0));
  const most = Math.max(...linear);
  const encoded = linear.map((channel) => {
    const value = channel / most;
    return value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;
  });
  return `vec3f(${encoded.map((channel) => channel.toFixed(3)).join(', ')})`;
}

// Planck's law every eighth of a decade from 1,000 K, deep red, through white near 6,500 K to
// 100,000 K. Hotter surfaces all show the same pale blue, since the eye sees only the tail of
// their light. A hot flow too thin to glow as a surface shines by its electrons instead, with a
// spectrum that falls as ν^-0.6 like the flares of the Milky Way's black hole, Hornstein et al.
// 2007. The colors are encoded for the screen. https://doi.org/10.1086/520762
export const blackbodyCode = /* wgsl */ `
  const thinGlow = ${shown((nm) => nm ** -1.4)};
  const blackbodies = array(${Array.from({ length: 17 }, (_, i) => {
    const kelvin = 10 ** (3 + i / 8);
    return shown((nm) => nm ** -5 / Math.expm1(1.438777e7 / (nm * kelvin)));
  }).join(', ')});

  fn blackbody(logKelvin: f32) -> vec3f {
    let at = clamp(8.0 * (logKelvin - 3.0), 0.0, 15.999);
    return mix(blackbodies[u32(at)], blackbodies[u32(at) + 1u], fract(at));
  }
`;
