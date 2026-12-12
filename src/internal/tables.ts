export const BASE83_CHARS =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~";

/**
 * 128-byte ASCII -> Base83 lookup table (2 L1 cache lines).
 * Invalid ASCII codes map to -1.
 */
export const BASE83_LUT = /*#__PURE__*/ (() => {
  const lut = new Int8Array(128).fill(-1);
  for (let i = 0; i < 83; i++) lut[BASE83_CHARS.charCodeAt(i)] = i;
  return lut;
})();

/**
 * sRGB [0..255] -> linear [0..1] LUT (256 float32 = 1 KB).
 */
export const SRGB_TO_LINEAR = /*#__PURE__*/ (() => {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const v = i / 255;
    lut[i] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }
  return lut;
})();

/**
 * Linear [0..1] -> sRGB [0..255] LUT (4096 bytes = 1 memory page).
 * Max step near 0 is 3294.6 / 4095 = 0.8045 < 1.0, guaranteeing <= 1 LSB error
 * across the entire [0, 1] range with zero Math.pow() calls at decode time.
 */
export const LINEAR_LUT_MAX = 4095;

export const LINEAR_TO_SRGB = /*#__PURE__*/ (() => {
  const lut = new Uint8Array(LINEAR_LUT_MAX + 1);
  for (let i = 0; i <= LINEAR_LUT_MAX; i++) {
    const v = i / LINEAR_LUT_MAX;
    lut[i] =
      ((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255 + 0.5) | 0;
  }
  return lut;
})();

/**
 * Decode a Base83 substring [start, end) without allocating slices or calling indexOf.
 * Returns -1 if any character is not a valid Base83 digit.
 */
export function decode83(str: string, start: number, end: number): number {
  let value = 0;
  for (let i = start; i < end; i++) {
    const code = str.charCodeAt(i);
    if (code >= 128) return -1;
    const digit = BASE83_LUT[code]!;
    if (digit < 0) return -1;
    value = value * 83 + digit;
  }
  return value;
}

/**
 * Convert a linear RGB channel value [0..1] to an sRGB byte [0..255] via LUT.
 */
export function linearToSrgbByte(value: number): number {
  return value <= 0
    ? 0
    : value >= 1
      ? 255
      : LINEAR_TO_SRGB[(value * LINEAR_LUT_MAX + 0.5) | 0]!;
}
