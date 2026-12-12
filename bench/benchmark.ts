import os from "node:os";
import { performance } from "node:perf_hooks";
import { decode as refDecode, encode as refEncode } from "blurhash";
import { decodeBlurHash, getBlurHashAverageColor } from "fast-blurhash";
import { decode, decodeDc, decodeDcCss, decodeInto } from "zeroblur";
import { encode } from "zeroblur/encode";

const HASHES_4X3 = [
  "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
  "LGF5]+Yk^6#M@-5c,1J5@[or[Q6.",
  "L6PZfSi_.AyE_3t7t7R**0o#DgR4",
  "LKO2?U%2Tw=w]~RBVZRi};RPxuwH",
  "L5H2EC=PM+yV0g-mq.wG9GtRegular".slice(0, 28),
  "L9AB*A%g00~q009F~qof00M{ayWB",
  "L35;~#of00WB~qay00ay00j[00ay",
  "LDGl#G%M00~q~qRjM{of00j[WBj[",
].filter((h) => h.length === 28);

// Build a deterministic 32x32 test image and a 9x9 worst-case hash
const SRC_32 = new Uint8ClampedArray(32 * 32 * 4);
for (let y = 0; y < 32; y++) {
  for (let x = 0; x < 32; x++) {
    const off = (y * 32 + x) * 4;
    SRC_32[off] = (x * 8) & 255;
    SRC_32[off + 1] = (y * 8) & 255;
    SRC_32[off + 2] = ((x + y) * 4) & 255;
    SRC_32[off + 3] = 255;
  }
}

const HASH_9X9 = refEncode(SRC_32, 32, 32, 9, 9);

interface BenchResult {
  name: string;
  opsPerSec: number;
  nsPerOp: number;
}

// Volatile sink to prevent dead-code elimination by V8 / JSC
let sink = 0;

function bench(name: string, fn: (iter: number) => number, minMs = 250, rounds = 7): BenchResult {
  // Warmup JIT
  let warmupIters = 1;
  const warmupStart = performance.now();
  while (performance.now() - warmupStart < 100) {
    for (let i = 0; i < warmupIters; i++) {
      sink ^= fn(i);
    }
    warmupIters = Math.min(warmupIters * 2, 16384);
  }

  // Calibrate batch size so each round takes >= minMs
  let batch = 64;
  while (true) {
    const t0 = performance.now();
    for (let i = 0; i < batch; i++) {
      sink ^= fn(i);
    }
    const elapsed = performance.now() - t0;
    if (elapsed >= minMs / 4 || batch >= 10_000_000) {
      batch = Math.max(1, Math.round((batch * minMs) / Math.max(elapsed, 0.1)));
      break;
    }
    batch *= 2;
  }

  const samples: number[] = [];
  for (let r = 0; r < rounds; r++) {
    const t0 = performance.now();
    for (let i = 0; i < batch; i++) {
      sink ^= fn(i);
    }
    const elapsedMs = performance.now() - t0;
    samples.push((batch / elapsedMs) * 1000);
  }

  samples.sort((a, b) => a - b);
  const medianOps = samples[Math.floor(samples.length / 2)]!;
  return {
    name,
    opsPerSec: medianOps,
    nsPerOp: 1e9 / medianOps,
  };
}

function formatOps(ops: number): string {
  if (ops >= 1_000_000) return `${(ops / 1_000_000).toFixed(2)}M ops/s`;
  if (ops >= 1_000) return `${(ops / 1_000).toFixed(1)}k ops/s`;
  return `${ops.toFixed(0)} ops/s`;
}

function formatTime(ns: number): string {
  if (ns >= 1_000_000) return `${(ns / 1_000_000).toFixed(2)} ms`;
  if (ns >= 1_000) return `${(ns / 1_000).toFixed(2)} µs`;
  return `${ns.toFixed(1)} ns`;
}

function printGroup(title: string, results: BenchResult[]) {
  const baseline = results[0]!;
  console.log(`\n### ${title}`);
  console.log("─".repeat(86));
  console.log(
    `${"Benchmark".padEnd(40)} ${"Median".padStart(16)} ${"Time/op".padStart(12)} ${"vs Base".padStart(12)}`,
  );
  console.log("─".repeat(86));
  for (const r of results) {
    const speedup = r.opsPerSec / baseline.opsPerSec;
    console.log(
      `${r.name.padEnd(40)} ${formatOps(r.opsPerSec).padStart(16)} ${formatTime(r.nsPerOp).padStart(12)} ${`${speedup.toFixed(2)}x`.padStart(12)}`,
    );
  }
  console.log("─".repeat(86));
}

const runtime =
  typeof (globalThis as { Bun?: { version: string } }).Bun !== "undefined"
    ? `Bun ${(globalThis as unknown as { Bun: { version: string } }).Bun.version}`
    : `Node.js ${process.version}`;

const cpu = os.cpus()[0]?.model.trim() ?? "Unknown CPU";

console.log("zeroblur benchmark suite");
console.log(`Runtime : ${runtime}`);
console.log(`CPU     : ${cpu} (${os.cpus().length} threads)`);
console.log(`OS/Arch : ${process.platform} ${process.arch}`);

const nHashes = HASHES_4X3.length;

// 1. Apples-to-apples: 32x32 (4x3)
printGroup("Apples-to-Apples: 32x32 Decode (4x3 components)", [
  bench("blurhash.decode (32x32)", (i) => {
    const p = refDecode(HASHES_4X3[i % nHashes]!, 32, 32);
    return p[0]! ^ p[4092]!;
  }),
  bench("fast-blurhash.decodeBlurHash (32x32)", (i) => {
    const p = decodeBlurHash(HASHES_4X3[i % nHashes]!, 32, 32);
    return p[0]! ^ p[4092]!;
  }),
  bench("zeroblur.decode (32x32)", (i) => {
    const p = decode(HASHES_4X3[i % nHashes]!, 32, 32);
    return p[0]! ^ p[4092]!;
  }),
]);

// 2. Apples-to-apples: 16x16 (4x3)
printGroup("Apples-to-Apples: 16x16 Decode (4x3 components)", [
  bench("blurhash.decode (16x16)", (i) => {
    const p = refDecode(HASHES_4X3[i % nHashes]!, 16, 16);
    return p[0]! ^ p[1020]!;
  }),
  bench("fast-blurhash.decodeBlurHash (16x16)", (i) => {
    const p = decodeBlurHash(HASHES_4X3[i % nHashes]!, 16, 16);
    return p[0]! ^ p[1020]!;
  }),
  bench("zeroblur.decode (16x16)", (i) => {
    const p = decode(HASHES_4X3[i % nHashes]!, 16, 16);
    return p[0]! ^ p[1020]!;
  }),
]);

// 3. Apples-to-apples: 4x4 (4x3)
printGroup("Apples-to-Apples: 4x4 Decode (4x3 components)", [
  bench("blurhash.decode (4x4)", (i) => {
    const p = refDecode(HASHES_4X3[i % nHashes]!, 4, 4);
    return p[0]! ^ p[60]!;
  }),
  bench("fast-blurhash.decodeBlurHash (4x4)", (i) => {
    const p = decodeBlurHash(HASHES_4X3[i % nHashes]!, 4, 4);
    return p[0]! ^ p[60]!;
  }),
  bench("zeroblur.decode (4x4)", (i) => {
    const p = decode(HASHES_4X3[i % nHashes]!, 4, 4);
    return p[0]! ^ p[60]!;
  }),
]);

// 4. Apples-to-apples: 32x32 worst-case 9x9 components
printGroup("Apples-to-Apples: 32x32 Decode (9x9 worst-case components)", [
  bench("blurhash.decode (32x32, 9x9)", () => {
    const p = refDecode(HASH_9X9, 32, 32);
    return p[0]! ^ p[4092]!;
  }),
  bench("fast-blurhash.decodeBlurHash (32x32, 9x9)", () => {
    const p = decodeBlurHash(HASH_9X9, 32, 32);
    return p[0]! ^ p[4092]!;
  }),
  bench("zeroblur.decode (32x32, 9x9)", () => {
    const p = decode(HASH_9X9, 32, 32);
    return p[0]! ^ p[4092]!;
  }),
]);

// 5. Fast Paths & Zero-Allocation Use Cases
const pool32 = new Uint8ClampedArray(32 * 32 * 4);
const pool4 = new Uint8ClampedArray(4 * 4 * 4);

printGroup("Fast Paths & Zero-Allocation Pooling", [
  bench("blurhash.decode (32x32 baseline)", (i) => {
    const p = refDecode(HASHES_4X3[i % nHashes]!, 32, 32);
    return p[0]! ^ p[4092]!;
  }),
  bench("zeroblur.decodeInto (32x32, 0-alloc)", (i) => {
    const p = decodeInto(HASHES_4X3[i % nHashes]!, 32, 32, pool32);
    return p[0]! ^ p[4092]!;
  }),
  bench("zeroblur.decodeInto (4x4, 0-alloc)", (i) => {
    const p = decodeInto(HASHES_4X3[i % nHashes]!, 4, 4, pool4);
    return p[0]! ^ p[60]!;
  }),
  bench("fast-blurhash.getBlurHashAverageColor", (i) => {
    const c = getBlurHashAverageColor(HASHES_4X3[i % nHashes]!);
    return c[0]! ^ c[2]!;
  }),
  bench("zeroblur.decodeDc (RGB tuple)", (i) => {
    const c = decodeDc(HASHES_4X3[i % nHashes]!);
    return c[0] ^ c[2];
  }),
  bench("zeroblur.decodeDcCss (SSR CSS string)", (i) => {
    const s = decodeDcCss(HASHES_4X3[i % nHashes]!);
    return s.length;
  }),
]);

// 6. Optional Encoder (zeroblur/encode vs blurhash.encode)
printGroup("Optional Encoder: 32x32 (4x3 components)", [
  bench("blurhash.encode (32x32, 4x3)", () => {
    const h = refEncode(SRC_32, 32, 32, 4, 3);
    return h.charCodeAt(0);
  }),
  bench("zeroblur/encode (32x32, 4x3)", () => {
    const h = encode(SRC_32, 32, 32, 4, 3);
    return h.charCodeAt(0);
  }),
]);

// Keep sink observable
if (sink === Number.MAX_SAFE_INTEGER) {
  console.log(sink);
}
