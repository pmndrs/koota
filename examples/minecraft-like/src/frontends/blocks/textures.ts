import leavesImg from '../../../assets/blocks/leaves.png';
import logSideImg from '../../../assets/blocks/log-side.png';
import logTopImg from '../../../assets/blocks/log-top.png';
import sandImg from '../../../assets/blocks/sand.png';
import snowImg from '../../../assets/blocks/snow-top.png';
import stoneImg from '../../../assets/blocks/stone.png';
import waterImg from '../../../assets/blocks/water.png';
import dirtImg from '../../../assets/dirt.jpg';
import grassImg from '../../../assets/grass.jpg';

export const TEXTURE_URLS = {
  grassTop: grassImg,
  dirt: dirtImg,
  stone: stoneImg,
  sand: sandImg,
  logSide: logSideImg,
  logTop: logTopImg,
  leaves: leavesImg,
  water: waterImg,
  snow: snowImg,
};

export type TextureName = keyof typeof TEXTURE_URLS;

// Every source is 16x16 pixel art, some of it upscaled.
const FACE_PIXELS = 16;
// How many grass rows hang down each column of the side face, a jagged fringe like Minecraft's.
const GRASS_FRINGE = [3, 4, 3, 3, 4, 2, 3, 4, 3, 3, 4, 3, 2, 3, 4, 3];

type Picture = CanvasImageSource & { width: number; height: number };

// Dirt with a fringe of grass along the top edge.
export function drawGrassSide(grass: Picture, dirt: Picture) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = FACE_PIXELS;
  const context = canvas.getContext('2d')!;
  context.drawImage(dirt, 0, 0, FACE_PIXELS, FACE_PIXELS);

  const columnWidth = grass.width / FACE_PIXELS;
  const rowHeight = grass.height / FACE_PIXELS;
  GRASS_FRINGE.forEach((rows, column) => {
    const sourceX = column * columnWidth;
    context.drawImage(grass, sourceX, 0, columnWidth, rows * rowHeight, column, 0, 1, rows);
  });

  return canvas;
}
