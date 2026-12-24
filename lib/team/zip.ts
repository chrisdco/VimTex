/**
 * A zip file without compression, enough to put a folder of notes in one file.
 * Text is small, and leaving compression out keeps this to one page of code.
 */
const encoder = new TextEncoder();

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Little-endian numbers, each as [value, bytes]. */
function record(...fields: [number, 2 | 4][]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(fields.reduce((sum, [, size]) => sum + size, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [value, size] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return out;
}

/** MS-DOS date and time, the only kind zip has: local, to two seconds. */
function dosTime(at: Date): [number, number] {
  return [
    (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1),
    ((Math.max(at.getFullYear(), 1980) - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
  ];
}

export class ZipWriter {
  private readonly parts: Uint8Array<ArrayBuffer>[] = [];
  private readonly index: Uint8Array<ArrayBuffer>[] = [];
  private size = 0;
  private files = 0;

  add(name: string, text: string, at: Date): void {
    const path = encoder.encode(name);
    const data = encoder.encode(text);
    const [time, date] = dosTime(at);
    // Version 2.0, names in UTF-8, stored as is.
    const shared: [number, 2 | 4][] = [
      [20, 2], [0x0800, 2], [0, 2], [time, 2], [date, 2],
      [crc32(data), 4], [data.length, 4], [data.length, 4], [path.length, 2], [0, 2],
    ];
    const start = this.size;
    const head = record([0x04034b50, 4], ...shared);
    this.size += head.length + path.length + data.length;
    this.files += 1;
    // Beyond this a zip needs a second, larger format.
    if (this.size > 0xffffffff || this.files > 0xffff) {
      throw new Error("This team is too large for one file.");
    }
    this.parts.push(head, path, data);
    this.index.push(
      record([0x02014b50, 4], [20, 2], ...shared, [0, 2], [0, 2], [0, 2], [0, 4], [start, 4]),
      path,
    );
  }

  finish(): Blob {
    const length = this.index.reduce((sum, part) => sum + part.length, 0);
    const end = record(
      [0x06054b50, 4], [0, 2], [0, 2], [this.files, 2], [this.files, 2], [length, 4], [this.size, 4], [0, 2],
    );
    return new Blob([...this.parts, ...this.index, end], { type: "application/zip" });
  }
}
