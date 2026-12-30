// PixiJS writes shader output to the canvas as it is, so shaders encode it from linear light.
export const linearToSrgb = `
  vec3 linearToSrgb(vec3 color) {
    vec3 curve = 1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055;
    return mix(curve, color * 12.92, step(color, vec3(0.0031308)));
  }
`;
