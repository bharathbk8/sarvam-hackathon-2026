// Shows when the listener hears a whistle in a recording.
// Usage: node tools/check-whistle.ts kitchen.wav
// Make the WAV first: ffmpeg -i kitchen.m4a -ac 1 -ar 48000 -c:a pcm_s16le kitchen.wav

import { readFileSync } from "node:fs";
import { WhistleListener } from "../src/whistle.ts";

for (const path of process.argv.slice(2)) {
  const file = readFileSync(path);
  const rate = file.readUInt32LE(24);
  const start = file.indexOf("data") + 8;
  if (file.readUInt16LE(22) !== 1 || file.readUInt16LE(34) !== 16) throw new Error(`${path} must be mono and 16-bit`);

  const listener = new WhistleListener(rate);
  const heard: string[] = [];
  for (let at = start; at + 256 <= file.length; at += 256) {
    const chunk = Float32Array.from({ length: 128 }, (_, i) => file.readInt16LE(at + i * 2) / 32768);
    if (listener.heard(chunk)) heard.push(`${((at - start) / 2 / rate).toFixed(1)}s`);
  }
  console.log(`${path}: ${heard.length} whistles ${heard.join(" ")}`);
}
