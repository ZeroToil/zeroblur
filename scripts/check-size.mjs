import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const MAX_DECODER_GZIP_BYTES = 2048; // 2.0 KiB hard CI ceiling (actual ~1.77 KiB gzip / ~1.57 KiB brotli)

const entries = [
  { label: "zeroblur (ESM)", file: "dist/index.mjs", budget: MAX_DECODER_GZIP_BYTES },
  { label: "zeroblur (CJS)", file: "dist/index.cjs", budget: MAX_DECODER_GZIP_BYTES },
  { label: "zeroblur/encode (ESM)", file: "dist/encode.mjs", budget: null },
  { label: "zeroblur/encode (CJS)", file: "dist/encode.cjs", budget: null },
];

const formatBytes = (bytes) => `${bytes} B (${(bytes / 1024).toFixed(2)} KB)`;

let failed = false;

console.log("\nBundle size report:");
console.log("─".repeat(78));
console.log(
  `${"Entry".padEnd(24)} ${"Minified".padEnd(18)} ${"Gzip".padEnd(18)} ${"Brotli".padEnd(18)}`,
);
console.log("─".repeat(78));

for (const entry of entries) {
  const raw = readFileSync(resolve(process.cwd(), entry.file));
  const gz = gzipSync(raw, { level: 9 });
  const br = brotliCompressSync(raw, {
    params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
  });

  console.log(
    `${entry.label.padEnd(24)} ${formatBytes(raw.byteLength).padEnd(18)} ${formatBytes(gz.byteLength).padEnd(18)} ${formatBytes(br.byteLength).padEnd(18)}`,
  );

  if (entry.budget !== null && gz.byteLength > entry.budget) {
    console.error(
      `ERROR: ${entry.label} gzip size (${gz.byteLength} B) exceeds budget (${entry.budget} B).`,
    );
    failed = true;
  }
}

console.log("─".repeat(78));

if (failed) {
  process.exit(1);
}
