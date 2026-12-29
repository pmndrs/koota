/**
 * A list of what one draw call draws, in the bytes of a struct of the shader. Numbers go in as
 * floats and those that are whole to the shader as integers.
 */
export function createInstances(words: number) {
  let floats = new Float32Array(words * 256);
  let integers = new Uint32Array(floats.buffer);
  let count = 0;

  return {
    get count() {
      return count;
    },
    get data() {
      return floats.subarray(0, count * words);
    },
    clear() {
      count = 0;
    },
    /** Hands out the next one to be written, by where it starts. */
    add() {
      if ((count + 1) * words > floats.length) {
        const last = floats;
        floats = new Float32Array(last.length * 2);
        floats.set(last);
        integers = new Uint32Array(floats.buffer);
      }
      return { floats, integers, start: count++ * words };
    },
  };
}
