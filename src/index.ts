import { ValidationError } from "./internal/error.js";
import {
  SRGB_TO_LINEAR,
  decode83,
  linearToSrgbByte,
} from "./internal/tables.js";

export { ValidationError } from "./internal/error.js";

export interface BlurhashValidationResult {
  readonly result: boolean;
  readonly errorReason?: string;
}

const MAX_COMPONENTS = 9;
const MAX_SIZE_FLAG = 80; // 9x9 - 1
const MAX_AC_VALUE = 6858; // 19^3 - 1
const MAX_COS_CACHE_ENTRIES = 64;
const MAX_CACHED_DIMENSION = 256;

/**
 * Quantized AC [0..18] -> signPow((q - 9) / 9, 2) LUT (19 float32 = 76 bytes).
 */
const AC_QUANT_LUT = /*#__PURE__*/ (() => {
  const lut = new Float32Array(19);
  for (let q = 0; q < 19; q++) {
    const n = (q - 9) / 9;
    lut[q] = n < 0 ? -(n * n) : n * n;
  }
  return lut;
})();

/**
 * Module-scoped scratch buffer for up to 9x9 = 81 RGB coefficients (972 bytes).
 */
const COLOR_SCRATCH = /*#__PURE__*/ new Float32Array(
  MAX_COMPONENTS * MAX_COMPONENTS * 3,
);

/**
 * Module-scoped scratch buffer for separable 1D Y-collapsed row coefficients
 * (max 9 RGB triples = 216 bytes, avoids float32->float64 widening in hot loop).
 */
const ROW_SCRATCH = /*#__PURE__*/ new Float64Array(MAX_COMPONENTS * 3);

/**
 * Bounded cache of precomputed cosine tables keyed by `(dimension << 4) | numComponents`.
 */
const COS_CACHE = /*#__PURE__*/ new Map<number, Float32Array>();

function getCosTable(dimension: number, numComponents: number): Float32Array {
  const cacheable = dimension <= MAX_CACHED_DIMENSION;
  const key = (dimension << 4) | numComponents;
  if (cacheable) {
    const cached = COS_CACHE.get(key);
    if (cached !== undefined) return cached;
  }
  const table = new Float32Array(dimension * numComponents);
  const scale = Math.PI / dimension;
  for (let pos = 0; pos < dimension; pos++) {
    const row = pos * numComponents;
    const step = scale * pos;
    table[row] = 1;
    for (let freq = 1; freq < numComponents; freq++) {
      table[row + freq] = Math.cos(step * freq);
    }
  }
  if (cacheable) {
    if (COS_CACHE.size >= MAX_COS_CACHE_ENTRIES) {
      COS_CACHE.delete(COS_CACHE.keys().next().value!);
    }
    COS_CACHE.set(key, table);
  }
  return table;
}

function decode83Strict(str: string, start: number, end: number): number {
  const val = decode83(str, start, end);
  if (val < 0) throw new ValidationError("Invalid Base83");
  return val;
}

function parseHeader(blurhash: string): number {
  if (typeof blurhash !== "string" || blurhash.length < 6) {
    throw new ValidationError("The blurhash string must be at least 6 characters");
  }
  const sizeFlag = decode83Strict(blurhash, 0, 1);
  if (sizeFlag > MAX_SIZE_FLAG) {
    throw new ValidationError("Invalid components");
  }
  const expectedLength = 4 + 2 * ((sizeFlag % 9) + 1) * (((sizeFlag / 9) | 0) + 1);
  if (blurhash.length !== expectedLength) {
    throw new ValidationError(
      `blurhash length mismatch: length is ${blurhash.length} but it should be ${expectedLength}`,
    );
  }
  return sizeFlag;
}

function parseDcValue(blurhash: string): number {
  parseHeader(blurhash);
  return decode83Strict(blurhash, 2, 6);
}

function validateDecodeArgs(
  width: number,
  height: number,
  punch: number | undefined,
): number {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new ValidationError("Invalid dimensions");
  }
  if (punch === undefined) return 1;
  if (!Number.isFinite(punch) || punch <= 0) {
    throw new ValidationError("Invalid punch");
  }
  return punch;
}

/**
 * Validate a BlurHash string's format, Base83 alphabet, component bounds,
 * and exact length according to the Wolt BlurHash specification.
 */
export function isBlurhashValid(blurhash: string): BlurhashValidationResult {
  try {
    const sizeFlag = parseHeader(blurhash);
    decode83Strict(blurhash, 1, 2);
    decode83Strict(blurhash, 2, 6);
    const componentCount = ((sizeFlag % 9) + 1) * (((sizeFlag / 9) | 0) + 1);
    for (let i = 1; i < componentCount; i++) {
      if (decode83Strict(blurhash, 4 + i * 2, 6 + i * 2) > MAX_AC_VALUE) {
        throw new ValidationError("Invalid AC");
      }
    }
    return { result: true };
  } catch (error) {
    return { result: false, errorReason: (error as Error).message };
  }
}

/**
 * Extract the 24-bit RGB DC (average) color directly from BlurHash chars [2..6]
 * without parsing AC components or running any DCT math.
 */
export function decodeDc(blurhash: string): [number, number, number] {
  const dc = parseDcValue(blurhash);
  return [(dc >> 16) & 255, (dc >> 8) & 255, dc & 255];
}

/**
 * Extract the 24-bit RGB DC (average) color directly as a CSS `"rgb(r, g, b)"` string.
 * Ideal for SSR / React / Next.js instant placeholders without `<canvas>`.
 */
export function decodeDcCss(blurhash: string): string {
  const dc = parseDcValue(blurhash);
  return `rgb(${(dc >> 16) & 255}, ${(dc >> 8) & 255}, ${dc & 255})`;
}

function decodeCore(
  blurhash: string,
  sizeFlag: number,
  width: number,
  height: number,
  out: Uint8ClampedArray,
  effectivePunch: number,
): Uint8ClampedArray {
  const numY = ((sizeFlag / 9) | 0) + 1;
  const numX = (sizeFlag % 9) + 1;
  const quantisedMaxValue = decode83Strict(blurhash, 1, 2);
  const dc = decode83Strict(blurhash, 2, 6);
  const componentCount = numX * numY;
  const maximumValue = ((quantisedMaxValue + 1) / 166) * effectivePunch;

  COLOR_SCRATCH[0] = SRGB_TO_LINEAR[(dc >> 16) & 255]!;
  COLOR_SCRATCH[1] = SRGB_TO_LINEAR[(dc >> 8) & 255]!;
  COLOR_SCRATCH[2] = SRGB_TO_LINEAR[dc & 255]!;

  for (let i = 1; i < componentCount; i++) {
    const val = decode83Strict(blurhash, 4 + i * 2, 6 + i * 2);
    if (val > MAX_AC_VALUE) throw new ValidationError("Invalid AC");
    const qR = (val / 361) | 0;
    const rem = val - qR * 361;
    const qG = (rem / 19) | 0;
    const base = i * 3;
    COLOR_SCRATCH[base] = AC_QUANT_LUT[qR]! * maximumValue;
    COLOR_SCRATCH[base + 1] = AC_QUANT_LUT[qG]! * maximumValue;
    COLOR_SCRATCH[base + 2] = AC_QUANT_LUT[rem - qG * 19]! * maximumValue;
  }

  const cosXTable = numX > 1 ? getCosTable(width, numX) : COLOR_SCRATCH;
  const cosYTable =
    numY === 1
      ? COLOR_SCRATCH
      : width === height && numX === numY
        ? cosXTable
        : getCosTable(height, numY);

  let pixelOffset = 0;

  for (let y = 0; y < height; y++) {
    const cosYBase = y * numY;

    // Separable Pass 1: collapse Y basis into ROW_SCRATCH (j = 0 has cos(0) === 1).
    for (let i = 0; i < numX; i++) {
      const base = i * 3;
      let r = COLOR_SCRATCH[base]!;
      let g = COLOR_SCRATCH[base + 1]!;
      let b = COLOR_SCRATCH[base + 2]!;

      for (let j = 1; j < numY; j++) {
        const cosY = cosYTable[cosYBase + j]!;
        const cIdx = (j * numX + i) * 3;
        r += COLOR_SCRATCH[cIdx]! * cosY;
        g += COLOR_SCRATCH[cIdx + 1]! * cosY;
        b += COLOR_SCRATCH[cIdx + 2]! * cosY;
      }

      ROW_SCRATCH[base] = r;
      ROW_SCRATCH[base + 1] = g;
      ROW_SCRATCH[base + 2] = b;
    }

    // Separable Pass 2: collapse X basis for each pixel in row y.
    const r0 = ROW_SCRATCH[0]!;
    const g0 = ROW_SCRATCH[1]!;
    const b0 = ROW_SCRATCH[2]!;

    if (numX === 4) {
      // Specialized register-hoisted hot path for the dominant 4xN BlurHash layout.
      const r1 = ROW_SCRATCH[3]!;
      const g1 = ROW_SCRATCH[4]!;
      const b1 = ROW_SCRATCH[5]!;
      const r2 = ROW_SCRATCH[6]!;
      const g2 = ROW_SCRATCH[7]!;
      const b2 = ROW_SCRATCH[8]!;
      const r3 = ROW_SCRATCH[9]!;
      const g3 = ROW_SCRATCH[10]!;
      const b3 = ROW_SCRATCH[11]!;

      for (let x = 0, cosXBase = 0; x < width; x++, cosXBase += 4) {
        const c1 = cosXTable[cosXBase + 1]!;
        const c2 = cosXTable[cosXBase + 2]!;
        const c3 = cosXTable[cosXBase + 3]!;
        const r = r0 + r1 * c1 + r2 * c2 + r3 * c3;
        const g = g0 + g1 * c1 + g2 * c2 + g3 * c3;
        const b = b0 + b1 * c1 + b2 * c2 + b3 * c3;
        out[pixelOffset] = linearToSrgbByte(r);
        out[pixelOffset + 1] = linearToSrgbByte(g);
        out[pixelOffset + 2] = linearToSrgbByte(b);
        out[pixelOffset + 3] = 255;
        pixelOffset += 4;
      }
    } else {
      for (let x = 0, cosXBase = 0; x < width; x++, cosXBase += numX) {
        let r = r0;
        let g = g0;
        let b = b0;

        for (let i = 1; i < numX; i++) {
          const cosX = cosXTable[cosXBase + i]!;
          const base = i * 3;
          r += ROW_SCRATCH[base]! * cosX;
          g += ROW_SCRATCH[base + 1]! * cosX;
          b += ROW_SCRATCH[base + 2]! * cosX;
        }

        out[pixelOffset] = linearToSrgbByte(r);
        out[pixelOffset + 1] = linearToSrgbByte(g);
        out[pixelOffset + 2] = linearToSrgbByte(b);
        out[pixelOffset + 3] = 255;
        pixelOffset += 4;
      }
    }
  }

  return out;
}

/**
 * Decode a BlurHash into a caller-provided RGBA `Uint8ClampedArray` with zero
 * heap allocations on cache hits (ideal for hot loops and canvas buffer pooling).
 */
export function decodeInto(
  blurhash: string,
  width: number,
  height: number,
  out: Uint8ClampedArray,
  punch?: number,
): Uint8ClampedArray {
  const effectivePunch = validateDecodeArgs(width, height, punch);
  if (!(out instanceof Uint8ClampedArray) || out.length < width * height * 4) {
    throw new ValidationError("Buffer too small");
  }
  return decodeCore(blurhash, parseHeader(blurhash), width, height, out, effectivePunch);
}

/**
 * Decode a BlurHash string into an RGBA `Uint8ClampedArray` of length `width * height * 4`.
 * Drop-in replacement for `blurhash.decode`.
 */
export function decode(
  blurhash: string,
  width: number,
  height: number,
  punch?: number,
): Uint8ClampedArray {
  const effectivePunch = validateDecodeArgs(width, height, punch);
  const sizeFlag = parseHeader(blurhash);
  return decodeCore(
    blurhash,
    sizeFlag,
    width,
    height,
    new Uint8ClampedArray(width * height * 4),
    effectivePunch,
  );
}
