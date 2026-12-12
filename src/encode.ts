import { ValidationError } from "./internal/error.js";
import {
  BASE83_CHARS,
  SRGB_TO_LINEAR,
  linearToSrgbByte,
} from "./internal/tables.js";

export { ValidationError } from "./internal/error.js";

function encode83(value: number, length: number): string {
  let result = "";
  let divisor = 1;
  for (let i = 1; i < length; i += 1) {
    divisor *= 83;
  }
  const intVal = Math.floor(value);
  for (let i = 0; i < length; i += 1) {
    const digit = Math.floor(intVal / divisor) % 83;
    result += BASE83_CHARS.charAt(digit);
    divisor /= 83;
  }
  return result;
}

function signSqrt(value: number): number {
  return value < 0 ? -Math.sqrt(-value) : Math.sqrt(value);
}

function encodeDc(r: number, g: number, b: number): number {
  return (linearToSrgbByte(r) << 16) + (linearToSrgbByte(g) << 8) + linearToSrgbByte(b);
}

function encodeAc(r: number, g: number, b: number, maximumValue: number): number {
  const invMax = 1 / maximumValue;
  const quantR = Math.max(0, Math.min(18, Math.floor(signSqrt(r * invMax) * 9 + 9.5)));
  const quantG = Math.max(0, Math.min(18, Math.floor(signSqrt(g * invMax) * 9 + 9.5)));
  const quantB = Math.max(0, Math.min(18, Math.floor(signSqrt(b * invMax) * 9 + 9.5)));
  return quantR * 361 + quantG * 19 + quantB;
}

function buildCosTable64(dimension: number, components: number): Float64Array {
  const table = new Float64Array(dimension * components);
  const scale = Math.PI / dimension;
  for (let pos = 0; pos < dimension; pos += 1) {
    const row = pos * components;
    const step = scale * pos;
    table[row] = 1;
    for (let freq = 1; freq < components; freq += 1) {
      table[row + freq] = Math.cos(step * freq);
    }
  }
  return table;
}

/**
 * Encode an RGBA pixel buffer into a BlurHash string using LUT-accelerated sRGB
 * conversion and a separable 2-pass forward DCT.
 */
export function encode(
  pixels: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  componentX: number,
  componentY: number,
): string {
  if (
    !Number.isInteger(componentX) ||
    !Number.isInteger(componentY) ||
    componentX < 1 ||
    componentX > 9 ||
    componentY < 1 ||
    componentY > 9
  ) {
    throw new ValidationError("BlurHash must have between 1 and 9 components");
  }
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new ValidationError("Width and height must be positive integers");
  }
  if (!pixels || pixels.length !== width * height * 4) {
    throw new ValidationError("Width and height must match the pixels array");
  }

  const cosX = buildCosTable64(width, componentX);
  const cosY =
    width === height && componentX === componentY
      ? cosX
      : buildCosTable64(height, componentY);

  const componentCount = componentX * componentY;
  const factors = new Float64Array(componentCount * 3);
  const rowAcc = new Float64Array(componentX * 3);
  const rowWidthFloats = componentX * 3;
  const bytesPerRow = width * 4;

  // Separable 2-pass forward DCT: convert sRGB->linear once per pixel.
  for (let y = 0; y < height; y += 1) {
    rowAcc.fill(0);
    let px = y * bytesPerRow;

    for (let x = 0; x < width; x += 1) {
      const lr = SRGB_TO_LINEAR[pixels[px]!]!;
      const lg = SRGB_TO_LINEAR[pixels[px + 1]!]!;
      const lb = SRGB_TO_LINEAR[pixels[px + 2]!]!;
      px += 4;

      rowAcc[0] = rowAcc[0]! + lr;
      rowAcc[1] = rowAcc[1]! + lg;
      rowAcc[2] = rowAcc[2]! + lb;

      const cosXBase = x * componentX;
      for (let cx = 1; cx < componentX; cx += 1) {
        const c = cosX[cosXBase + cx]!;
        const idx = cx * 3;
        rowAcc[idx] = rowAcc[idx]! + lr * c;
        rowAcc[idx + 1] = rowAcc[idx + 1]! + lg * c;
        rowAcc[idx + 2] = rowAcc[idx + 2]! + lb * c;
      }
    }

    const cosYBase = y * componentY;
    for (let cy = 0; cy < componentY; cy += 1) {
      const cY = cosY[cosYBase + cy]!;
      const fRow = cy * rowWidthFloats;
      for (let k = 0; k < rowWidthFloats; k += 1) {
        factors[fRow + k] = factors[fRow + k]! + rowAcc[k]! * cY;
      }
    }
  }

  const invArea = 1 / (width * height);
  factors[0] = factors[0]! * invArea;
  factors[1] = factors[1]! * invArea;
  factors[2] = factors[2]! * invArea;

  const acScale = 2 * invArea;
  for (let i = 3; i < factors.length; i += 1) {
    factors[i] = factors[i]! * acScale;
  }

  const sizeFlag = componentX - 1 + (componentY - 1) * 9;
  let hash = encode83(sizeFlag, 1);

  let maximumValue = 1;
  if (componentCount > 1) {
    let actualMaximumValue = 0;
    for (let i = 3; i < factors.length; i += 1) {
      const absVal = Math.abs(factors[i]!);
      if (absVal > actualMaximumValue) {
        actualMaximumValue = absVal;
      }
    }
    const quantisedMaximumValue = Math.max(
      0,
      Math.min(82, Math.floor(actualMaximumValue * 166 - 0.5)),
    );
    maximumValue = (quantisedMaximumValue + 1) / 166;
    hash += encode83(quantisedMaximumValue, 1);
  } else {
    hash += encode83(0, 1);
  }

  hash += encode83(encodeDc(factors[0]!, factors[1]!, factors[2]!), 4);

  for (let i = 1; i < componentCount; i += 1) {
    const base = i * 3;
    hash += encode83(
      encodeAc(factors[base]!, factors[base + 1]!, factors[base + 2]!, maximumValue),
      2,
    );
  }

  return hash;
}
