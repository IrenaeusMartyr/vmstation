/** A zip archive, written one file after another. Names are UTF-8, and nothing here is near the 4 GB where zip64 starts */
import fs from "node:fs";
import { crc32, deflateRawSync } from "node:zlib";

const DEFLATE = 8;
const UTF8_NAMES = 0x0800;
const VERSION = 20;

export class ZipFile {
  private readonly fd: number;
  private readonly entries: Buffer[] = [];
  private at = 0;
  private readonly time: number;
  private readonly date: number;

  constructor(readonly path: string, when = new Date()) {
    this.fd = fs.openSync(path, "w");
    this.time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
    this.date = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  }

  private write(b: Buffer) {
    fs.writeSync(this.fd, b);
    this.at += b.length;
  }

  add(name: string, content: string | Buffer) {
    const data = Buffer.from(content as string);
    const packed = deflateRawSync(data, { level: 9 });
    const label = Buffer.from(name, "utf8");
    // What the header before the file and the one in the list at the end have in common
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(VERSION, 0);
    shared.writeUInt16LE(UTF8_NAMES, 2);
    shared.writeUInt16LE(DEFLATE, 4);
    shared.writeUInt16LE(this.time, 6);
    shared.writeUInt16LE(this.date, 8);
    shared.writeUInt32LE(crc32(data), 10);
    shared.writeUInt32LE(packed.length, 14);
    shared.writeUInt32LE(data.length, 18);
    shared.writeUInt16LE(label.length, 22);
    const listed = Buffer.alloc(46);
    listed.writeUInt32LE(0x02014b50, 0);
    listed.writeUInt16LE(VERSION, 4);
    shared.copy(listed, 6);
    listed.writeUInt32LE(this.at, 42);
    this.entries.push(listed, label);
    const signature = Buffer.alloc(4);
    signature.writeUInt32LE(0x04034b50, 0);
    this.write(Buffer.concat([signature, shared, label, packed]));
  }

  close() {
    const start = this.at;
    const list = Buffer.concat(this.entries);
    this.write(list);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.entries.length / 2, 8);
    end.writeUInt16LE(this.entries.length / 2, 10);
    end.writeUInt32LE(list.length, 12);
    end.writeUInt32LE(start, 16);
    this.write(end);
    fs.closeSync(this.fd);
  }
}
