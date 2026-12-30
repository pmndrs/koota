import { Texture } from 'pixi.js';
import { Cubemap, Skybox } from 'pixi3d/pixi7';
import { Color, Vector3 } from 'three';

/** Paints a clear sky onto the faces of a cube, with a glow around the sun. */
export function createSky(sun: Vector3) {
  const towardSun = sun.clone().normalize();
  const direction = new Vector3();
  const color = new Color();

  // Each face maps its pixels, from -1 to 1 rightward and downward, to a direction from the center.
  function paint(toDirection: (right: number, down: number) => [number, number, number]) {
    const canvas = document.createElement('canvas');
    const size = (canvas.width = canvas.height = 128);
    const context = canvas.getContext('2d')!;
    const image = context.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      const right = ((i % size) + 0.5) / (size / 2) - 1;
      const down = (Math.floor(i / size) + 0.5) / (size / 2) - 1;
      direction.set(...toDirection(right, down)).normalize();

      // Pale at the horizon, blue overhead and white around the sun.
      const haze = (1 - Math.max(direction.y, 0)) ** 4;
      const glow = Math.max(direction.dot(towardSun), 0) ** 12;
      color.setRGB(0.4, 0.49, 0.65);
      color.lerp({ r: 0.69, g: 0.75, b: 0.8 } as Color, haze);
      color.lerp({ r: 1, g: 1, b: 1 } as Color, glow);
      image.data.set([color.r * 255, color.g * 255, color.b * 255, 255], i * 4);
    }
    context.putImageData(image, 0, 0);
    return Texture.from(canvas);
  }

  return new Skybox(
    Cubemap.fromFaces({
      posx: paint((right, down) => [1, -down, -right]),
      negx: paint((right, down) => [-1, -down, right]),
      posy: paint((right, down) => [right, 1, down]),
      negy: paint((right, down) => [right, -1, -down]),
      posz: paint((right, down) => [right, -down, 1]),
      negz: paint((right, down) => [-right, -down, -1]),
    })
  );
}
