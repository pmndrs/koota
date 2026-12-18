/** Reads an unsigned LEB128 value and returns it with the position after it. */
function readUnsigned(bytes: Uint8Array, at: number): [value: number, next: number] {
  let value = 0;
  let shift = 0;
  for (;;) {
    const byte = bytes[at++];
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return [value >>> 0, at];
    shift += 7;
  }
}

type Section = { start: number; end: number; name: string | undefined; payload: number };

/** Lists the sections of a module. Custom sections carry their name and where their data starts. */
function readSections(bytes: Uint8Array): Section[] {
  const sections: Section[] = [];
  let at = 8;
  while (at < bytes.length) {
    const start = at;
    const id = bytes[at++];
    const [size, body] = readUnsigned(bytes, at);
    const end = body + size;
    let name: string | undefined;
    let payload = body;
    if (id === 0) {
      const [length, text] = readUnsigned(bytes, body);
      name = new TextDecoder().decode(bytes.subarray(text, text + length));
      payload = text + length;
    }
    sections.push({ start, end, name, payload });
    at = end;
  }
  return sections;
}

/** Text of every custom section with the name, joined in module order. */
export function readCustomSection(bytes: Uint8Array, name: string): string {
  const decoder = new TextDecoder();
  return readSections(bytes)
    .filter((section) => section.name === name)
    .map((section) => decoder.decode(bytes.subarray(section.payload, section.end)))
    .join('');
}

/** Copies the module without the named custom sections. */
export function removeCustomSection(bytes: Uint8Array, name: string): Uint8Array {
  const kept = readSections(bytes).filter((section) => section.name !== name);
  const out = new Uint8Array(8 + kept.reduce((sum, section) => sum + section.end - section.start, 0));
  out.set(bytes.subarray(0, 8));
  let at = 8;
  for (const section of kept) {
    out.set(bytes.subarray(section.start, section.end), at);
    at += section.end - section.start;
  }
  return out;
}
