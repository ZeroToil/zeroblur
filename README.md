# zeroblur

**Ultra-fast, zero-dependency, zero-allocation BlurHash decoder (and optional tree-shakeable encoder) engineered for browsers, Node.js, Bun, Deno, and Edge/Cloudflare Workers.**

`zeroblur` implements the full [Wolt BlurHash](https://blurha.sh/) specification from scratch with an L1-cache-resident lookup table architecture, a separable 2-pass DCT, and zero per-call scratch allocations — delivering **~15× faster `32×32` decoding** than official `blurhash`, **1.3×–4× faster** than `fast-blurhash`, **~17–20 ns DC color extraction**, and **~48×–75× faster encoding**, all with `<= 1 LSB` channel accuracy and full input validation.

- **Zero runtime dependencies** — pure standard ECMAScript + TypedArrays. Runs everywhere (browsers, Node 18+, Bun, Deno, Cloudflare Workers, Vercel Edge).
- **Zero-allocation hot path** — `decodeInto()` writes directly into a pooled `Uint8ClampedArray` with zero heap allocations on cache hits.
- **L1-cache LUTs + separable 2-pass DCT** — zero `Math.pow()`, zero `String.indexOf()`, and zero `Math.cos()` on cached dimensions.
- **Instant SSR placeholders** — `decodeDc()` & `decodeDcCss()` read the 24-bit average color directly from chars `[2..6]` in ~20 ns with no `<canvas>` required.
- **Drop-in replacement** — compatible with `blurhash.decode`, `isBlurhashValid`, and `ValidationError`, with strict Base83 & bounds validation and spec-accurate floating-point `punch`.
- **Tree-shakeable & tiny** — `"sideEffects": false`, dual ESM/CJS + TypeScript types, and an isolated `zeroblur/encode` subpath so the decoder stays **1.77 KB gzipped (1.57 KB Brotli)**.

---

## Installation

```bash
npm install zeroblur
# or
bun add zeroblur
# or
pnpm add zeroblur
```

---

## Quickstart

```ts
import { decode, decodeDcCss, isBlurhashValid } from "zeroblur";

const hash = "LEHV6nWB2yk8pyo0adR*.7kCMdnj";

if (isBlurhashValid(hash).result) {
  // Instant CSS color for SSR / initial paint (~20 ns, no canvas)
  const bg = decodeDcCss(hash); // "rgb(151, 150, 149)"

  // Full RGBA Uint8ClampedArray (width * height * 4 bytes)
  const pixels = decode(hash, 32, 32);
}
```

---

## Usage Examples

### 1. Browser `<canvas>` with Zero-Allocation Buffer Pooling (`decodeInto`)

For virtualized grids, infinite feeds, or catalogue lists decoding hundreds of thumbnails, reuse a single `ImageData` buffer to eliminate GC pressure completely:

```ts
import { decodeInto } from "zeroblur";

const SIZE = 32;
const canvas = document.createElement("canvas");
canvas.width = SIZE;
canvas.height = SIZE;
const ctx = canvas.getContext("2d")!;
const imageData = ctx.createImageData(SIZE, SIZE);

export function renderBlurhashToDataUrl(hash: string): string {
  // Zero heap allocations on every call after the first SIZE x numComponents hit
  decodeInto(hash, SIZE, SIZE, imageData.data);
  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL();
}
```

> **Tip:** For small UI cards scaled with CSS `object-cover` and GPU bilinear filtering, decoding at `4×4` or `16×16` instead of `32×32` is visually near-identical and **10×–30× faster** (~290–400 ns at `4×4`).

### 2. React / Next.js SSR (`decodeDcCss` + Lazy `<canvas>` Upgrade)

Paint the average DC color immediately in HTML during SSR/RSC with zero client JS, then progressively upgrade to the full BlurHash gradient on the client:

```tsx
"use client";

import { useEffect, useRef } from "react";
import { decodeInto, decodeDcCss } from "zeroblur";

export function BlurhashPlaceholder({
  hash,
  width = 16,
  height = 16,
  className,
}: {
  hash: string;
  width?: number;
  height?: number;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const imageData = ctx.createImageData(width, height);
    decodeInto(hash, width, height, imageData.data);
    ctx.putImageData(imageData, 0, 0);
  }, [hash, width, height]);

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      className={className}
      style={{ backgroundColor: decodeDcCss(hash) }}
      aria-hidden="true"
    />
  );
}
```

### 3. Node.js, Bun, Deno & Cloudflare Workers / Edge

Because `zeroblur` uses only standard TypedArrays and has zero DOM or Node.js runtime dependencies, it runs natively in Edge Workers and serverless functions:

```ts
import { decode, decodeDcCss, isBlurhashValid } from "zeroblur";

export default {
  fetch(request: Request): Response {
    const hash = new URL(request.url).searchParams.get("hash") ?? "";
    const check = isBlurhashValid(hash);
    if (!check.result) {
      return new Response(check.errorReason, { status: 400 });
    }
    const cssColor = decodeDcCss(hash);
    const rgba = decode(hash, 16, 16);
    return Response.json({ cssColor, bytes: rgba.byteLength });
  },
};
```

### 4. Optional Encoder (`zeroblur/encode`)

The encoder lives under a separate subpath export so browser bundles that only decode never pay for encoder code:

```ts
import { encode } from "zeroblur/encode";

// pixels: RGBA Uint8ClampedArray or Uint8Array of length width * height * 4
const hash = encode(pixels, width, height, 4, 3);
```

---

## API Reference

### `decode(blurhash, width, height, punch?)`

```ts
function decode(
  blurhash: string,
  width: number,
  height: number,
  punch?: number,
): Uint8ClampedArray;
```

Drop-in replacement for `blurhash.decode`. Decodes `blurhash` into a newly allocated RGBA `Uint8ClampedArray` of length `width * height * 4` (alpha is always `255`).

- `punch` defaults to `1` and must be a positive finite number. Unlike `blurhash@2.0.5` (which has an upstream `punch | 1` bitwise-OR bug that coerces `0.5` to `1` and `2` to `3`), `zeroblur` implements floating-point `punch` per the official Wolt BlurHash specification.
- Throws `ValidationError` on invalid BlurHash strings, non-positive/non-integer dimensions, or invalid `punch`.

### `decodeInto(blurhash, width, height, out, punch?)`

```ts
function decodeInto(
  blurhash: string,
  width: number,
  height: number,
  out: Uint8ClampedArray,
  punch?: number,
): Uint8ClampedArray;
```

Writes decoded RGBA pixels into caller-provided `out` (`out.length >= width * height * 4`) and returns `out`. Performs **zero heap allocations** once the `(dimension, numComponents)` cosine table is cached.

### `decodeDc(blurhash)`

```ts
function decodeDc(blurhash: string): [number, number, number];
```

Extracts the 24-bit `[r, g, b]` average (DC) color directly from characters `[2..6]` with 5 table lookups and 3 bit shifts — no AC decoding, no DCT math. Throws `ValidationError` on invalid header/length/DC characters.

### `decodeDcCss(blurhash)`

```ts
function decodeDcCss(blurhash: string): string;
```

Returns the average (DC) color formatted directly as `"rgb(r, g, b)"` without allocating an intermediate tuple.

### `isBlurhashValid(blurhash)`

```ts
function isBlurhashValid(blurhash: string): {
  readonly result: boolean;
  readonly errorReason?: string;
};
```

Validates string type, minimum length (`>= 6`), Base83 alphabet across every character, component bounds (`1×1`–`9×9`), AC range (`<= 6858`), and exact length (`4 + 2 * numX * numY`). Never throws.

### `ValidationError`

```ts
class ValidationError extends Error {
  name: "ValidationError";
}
```

Thrown by `decode`, `decodeInto`, `decodeDc`, `decodeDcCss`, and `encode` when inputs fail validation.

### `encode(pixels, width, height, componentX, componentY)` (`zeroblur/encode`)

```ts
function encode(
  pixels: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  componentX: number,
  componentY: number,
): string;
```

Encodes an RGBA pixel buffer into a BlurHash string using `SRGB_TO_LINEAR` LUTs and a separable 2-pass forward DCT. Throws `ValidationError` if `componentX`/`componentY` are outside `1..9`, dimensions are invalid, or `pixels.length !== width * height * 4`.

---

## Architecture: Why `zeroblur` Is Fast

`zeroblur` is designed around mechanical sympathy for modern CPU caches and JavaScript JITs (V8 TurboFan & JavaScriptCore FTL):

| Component | Structure | Size | What it eliminates |
|---|---|---|---|
| **Base83 LUT** | `Int8Array(128)` | 128 B (2 cache lines) | `String.indexOf()` O(83) scans & single-char slice allocations |
| **sRGB → Linear LUT** | `Float32Array(256)` | 1 KB | `Math.pow()` on DC/pixel sRGB decoding |
| **AC Quantization LUT** | `Float32Array(19)` | 76 B | `signPow((q - 9) / 9, 2)` calls per AC channel |
| **Linear → sRGB LUT** | `Uint8Array(4096)` | 4 KB (1 memory page) | `Math.pow(v, 1 / 2.4)` × 3 per output pixel (`<= 1 LSB` exactness guaranteed because max slope `3294.6 / 4095 = 0.8045 < 1.0`) |
| **Bounded Cosine Cache** | `Map<number, Float32Array>` | ≤ 64 entries, dim ≤ 256 | `Math.cos()` calls on repeated dimensions; integer key `(dim << 4) \| n` avoids string key allocations |
| **Scratch Buffers** | `COLOR_SCRATCH` (`Float32Array(243)`) + `ROW_SCRATCH` (`Float64Array(27)`) | 1.19 KB | Per-call typed-array & object allocations (0 GC pressure) |
| **Separable 2-Pass DCT** | Y-collapse per row → X-collapse per pixel + register-hoisted `numX === 4` fast path | — | Reduces inner pixel loop from `O(numX × numY)` to `O(numX)` (3×–7× fewer FLOPs) and skips `cos(0) = 1` multiplications |

---

## Bundle Size

Measured on production `dist/` bundles (`npm run build && npm run size`):

| Entry | Minified | Gzip (level 9) | Brotli (quality 11) |
|---|---:|---:|---:|
| `zeroblur` (ESM) | 3,544 B (3.46 KB) | **1,811 B (1.77 KB)** | **1,605 B (1.57 KB)** |
| `zeroblur` (CJS) | 3,579 B (3.50 KB) | 1,818 B (1.78 KB) | 1,619 B (1.58 KB) |
| `zeroblur/encode` (ESM) | 2,351 B (2.30 KB) | **1,244 B (1.21 KB)** | **1,094 B (1.07 KB)** |
| `zeroblur/encode` (CJS) | 2,366 B (2.31 KB) | 1,251 B (1.22 KB) | 1,099 B (1.07 KB) |

---

## Benchmarks

Benchmarks are run against the built production bundles (`dist/index.mjs`, `dist/encode.mjs`) comparing `zeroblur@0.1.0`, `blurhash@2.0.5`, and `fast-blurhash@1.2.0` across a rotating pool of real-world BlurHash strings, with JIT warmup, an anti-DCE volatile sink, and 7 timed rounds per entry (median reported).

**Machine:** Intel Core i9-12900K (24 threads), Windows x64  
**Reproduce locally:** `bun run build && bun run bench && bun run bench:node`

### Apples-to-Apples Decode (Full RGBA Allocation Included)

#### Node.js v24.16.0 (V8)

| Scenario | `blurhash` | `fast-blurhash` | `zeroblur` | Speedup vs `blurhash` | Speedup vs `fast-blurhash` |
|---|---:|---:|---:|---:|---:|
| `32×32` (`4×3` components) | 5.5k ops/s (181.1 µs) | 62.8k ops/s (15.9 µs) | **84.3k ops/s (11.9 µs)** | **15.3×** | **1.34×** |
| `16×16` (`4×3` components) | 23.3k ops/s (43.0 µs) | 168.6k ops/s (5.93 µs) | **325.2k ops/s (3.07 µs)** | **14.0×** | **1.93×** |
| `4×4` (`4×3` components) | 285.1k ops/s (3.51 µs) | 607.6k ops/s (1.65 µs) | **2.47M ops/s (405 ns)** | **8.7×** | **4.07×** |
| `32×32` (`9×9` worst case) | 1.1k ops/s (924.6 µs) | 31.3k ops/s (31.9 µs) | **33.5k ops/s (29.9 µs)** | **31.0×** | **1.07×** |

#### Bun 1.4.5 (JavaScriptCore)

| Scenario | `blurhash` | `fast-blurhash` | `zeroblur` | Speedup vs `blurhash` | Speedup vs `fast-blurhash` |
|---|---:|---:|---:|---:|---:|
| `32×32` (`4×3` components) | 7.5k ops/s (133.8 µs) | 82.2k ops/s (12.2 µs) | **114.3k ops/s (8.75 µs)** | **15.3×** | **1.39×** |
| `16×16` (`4×3` components) | 28.5k ops/s (35.1 µs) | 254.4k ops/s (3.93 µs) | **436.4k ops/s (2.29 µs)** | **15.3×** | **1.72×** |
| `4×4` (`4×3` components) | 337.8k ops/s (2.96 µs) | 1.24M ops/s (805 ns) | **3.45M ops/s (290 ns)** | **10.2×** | **2.78×** |
| `32×32` (`9×9` worst case) | 1.6k ops/s (638.3 µs) | 40.1k ops/s (25.0 µs) | **47.5k ops/s (21.1 µs)** | **30.3×** | **1.18×** |

### Fast Paths, Zero-Allocation Pooling & Encoder

| Use Case | Node.js v24.16.0 (V8) | Bun 1.4.5 (JSC) | Notes |
|---|---:|---:|---|
| `zeroblur.decodeInto (32×32, 0-alloc)` | **106.6k ops/s (9.38 µs)** | **121.8k ops/s (8.21 µs)** | 16×–21× vs `blurhash.decode (32×32)` |
| `zeroblur.decodeInto (4×4, 0-alloc)` | **2.37M ops/s (422 ns)** | **2.74M ops/s (364 ns)** | 366×–472× vs `blurhash.decode (32×32)` |
| `fast-blurhash.getBlurHashAverageColor` | 24.52M ops/s (40.8 ns) | 21.58M ops/s (46.3 ns) | Reference DC helper |
| `zeroblur.decodeDc` (RGB tuple) | **50.22M ops/s (19.9 ns)** | **60.14M ops/s (16.6 ns)** | **2.1×–2.8×** faster than `fast-blurhash` DC |
| `zeroblur.decodeDcCss` (SSR string) | **42.57M ops/s (23.5 ns)** | **39.95M ops/s (25.0 ns)** | Direct `"rgb(r, g, b)"` without canvas |
| `blurhash.encode (32×32, 4×3)` | 1.4k ops/s (737.1 µs) | 1.7k ops/s (594.6 µs) | Official reference encoder |
| `zeroblur/encode (32×32, 4×3)` | **65.0k ops/s (15.4 µs)** | **125.6k ops/s (7.96 µs)** | **47.9×–74.7×** faster than `blurhash.encode` |

---

## License

[MIT](./LICENSE) © Adam Klement
