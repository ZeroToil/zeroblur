import { describe, expect, it } from "vitest";
import {
  decode as refDecode,
  encode as refEncode,
  isBlurhashValid as refIsBlurhashValid,
} from "blurhash";
import { getBlurHashAverageColor } from "fast-blurhash";
import {
  ValidationError,
  decode,
  decodeDc,
  decodeDcCss,
  decodeInto,
  isBlurhashValid,
} from "../src/index.js";

const SAMPLE_HASHES = [
  "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
  "LGF5]+Yk^6#M@-5c,1J5@[or[Q6.",
  "L6PZfSi_.AyE_3t7t7R**0o#DgR4",
  "LKO2?U%2Tw=w]~RBVZRi};RPxuwH",
  "U~TSUA~q~q%M%M-;M{M{t7WBWBj[j[ayayfQ",
  "000000", // 1x1 black
  refEncode(new Uint8ClampedArray([255, 255, 255, 255]), 1, 1, 1, 1), // 1x1 white
];

const BASE83 =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~";

/**
 * Pure double-precision Wolt BlurHash reference decoder that implements
 * floating-point `punch` per the Wolt specification (unlike blurhash@2.0.5
 * which has the upstream `punch | 1` bitwise-OR bug).
 */
function woltSpecReferenceDecode(
  blurhash: string,
  width: number,
  height: number,
  punch = 1,
): Uint8ClampedArray {
  const decode83 = (s: string) => {
    let v = 0;
    for (let i = 0; i < s.length; i += 1) {
      v = v * 83 + BASE83.indexOf(s[i]!);
    }
    return v;
  };
  const srgbToLinear = (value: number) => {
    const v = value / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const linearToSrgb = (value: number) => {
    const v = Math.max(0, Math.min(1, value));
    return v <= 0.0031308
      ? Math.trunc(v * 12.92 * 255 + 0.5)
      : Math.trunc((1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255 + 0.5);
  };
  const signPow = (val: number, exp: number) =>
    (val < 0 ? -1 : 1) * Math.pow(Math.abs(val), exp);

  const sizeFlag = decode83(blurhash.slice(0, 1));
  const numY = Math.floor(sizeFlag / 9) + 1;
  const numX = (sizeFlag % 9) + 1;
  const maxVal = ((decode83(blurhash.slice(1, 2)) + 1) / 166) * punch;

  const colors: [number, number, number][] = [];
  const dc = decode83(blurhash.slice(2, 6));
  colors.push([
    srgbToLinear((dc >> 16) & 255),
    srgbToLinear((dc >> 8) & 255),
    srgbToLinear(dc & 255),
  ]);

  for (let i = 1; i < numX * numY; i += 1) {
    const val = decode83(blurhash.slice(4 + i * 2, 6 + i * 2));
    const qR = Math.floor(val / 361);
    const qG = Math.floor(val / 19) % 19;
    const qB = val % 19;
    colors.push([
      signPow((qR - 9) / 9, 2) * maxVal,
      signPow((qG - 9) / 9, 2) * maxVal,
      signPow((qB - 9) / 9, 2) * maxVal,
    ]);
  }

  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let j = 0; j < numY; j += 1) {
        const cosY = Math.cos((Math.PI * y * j) / height);
        for (let i = 0; i < numX; i += 1) {
          const basis = Math.cos((Math.PI * x * i) / width) * cosY;
          const c = colors[i + j * numX]!;
          r += c[0] * basis;
          g += c[1] * basis;
          b += c[2] * basis;
        }
      }
      const off = (y * width + x) * 4;
      out[off] = linearToSrgb(r);
      out[off + 1] = linearToSrgb(g);
      out[off + 2] = linearToSrgb(b);
      out[off + 3] = 255;
    }
  }
  return out;
}

function makeSyntheticImage(width: number, height: number): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      const fx = x / Math.max(1, width - 1);
      const fy = y / Math.max(1, height - 1);
      pixels[off] = Math.round(255 * fx);
      pixels[off + 1] = Math.round(255 * fy);
      pixels[off + 2] = Math.round(128 + 127 * Math.sin((fx + fy) * Math.PI));
      pixels[off + 3] = 255;
    }
  }
  return pixels;
}

function maxChannelDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  expect(a.length).toBe(b.length);
  let maxDiff = 0;
  for (let i = 0; i < a.length; i += 1) {
    const diff = Math.abs(a[i]! - b[i]!);
    if (diff > maxDiff) maxDiff = diff;
  }
  return maxDiff;
}

describe("zeroblur decode parity against official blurhash", () => {
  it("matches official blurhash (maxDiff <= 1) across all 81 component sizes (1x1..9x9)", () => {
    const src = makeSyntheticImage(16, 16);
    for (let cx = 1; cx <= 9; cx += 1) {
      for (let cy = 1; cy <= 9; cy += 1) {
        const hash = refEncode(src, 16, 16, cx, cy);
        const actual = decode(hash, 16, 16);
        const expected = refDecode(hash, 16, 16);
        expect(maxChannelDiff(actual, expected)).toBeLessThanOrEqual(1);
      }
    }
  });

  it("matches official blurhash across square, tiny, and rectangular resolutions", () => {
    const resolutions: [number, number][] = [
      [1, 1],
      [4, 4],
      [16, 16],
      [32, 32],
      [64, 36],
      [17, 29],
    ];

    for (const hash of SAMPLE_HASHES) {
      for (const [w, h] of resolutions) {
        const actual = decode(hash, w, h);
        const expected = refDecode(hash, w, h);
        expect(actual.length).toBe(w * h * 4);
        expect(maxChannelDiff(actual, expected)).toBeLessThanOrEqual(1);
        for (let i = 3; i < actual.length; i += 4) {
          expect(actual[i]).toBe(255);
        }
      }
    }
  });

  it("matches Wolt specification across punch values (0.5, 1, 2) with maxDiff <= 1", () => {
    const punches = [0.5, 1, 2];
    for (const hash of SAMPLE_HASHES.slice(0, 5)) {
      for (const punch of punches) {
        const actual = decode(hash, 32, 32, punch);
        const specExpected = woltSpecReferenceDecode(hash, 32, 32, punch);
        expect(maxChannelDiff(actual, specExpected)).toBeLessThanOrEqual(1);

        // For punch = 1, also assert direct parity with official blurhash@2.0.5
        // (blurhash@2.0.5 has an upstream `punch | 1` bug for non-odd values like 0.5 and 2).
        if (punch === 1) {
          const official = refDecode(hash, 32, 32, 1);
          expect(maxChannelDiff(actual, official)).toBeLessThanOrEqual(1);
        }
      }
    }

    // Verify contrast actually scales with fractional/even punch: 0.5 < 1 < 2
    const hash = SAMPLE_HASHES[0]!;
    const pHalf = decode(hash, 16, 16, 0.5);
    const pOne = decode(hash, 16, 16, 1);
    const pTwo = decode(hash, 16, 16, 2);
    const spread = (buf: Uint8ClampedArray) => {
      let min = 255;
      let max = 0;
      for (let i = 0; i < buf.length; i += 4) {
        const lum = buf[i]! + buf[i + 1]! + buf[i + 2]!;
        if (lum < min) min = lum;
        if (lum > max) max = lum;
      }
      return max - min;
    };
    expect(spread(pHalf)).toBeLessThan(spread(pOne));
    expect(spread(pOne)).toBeLessThan(spread(pTwo));
  });

  it("handles large non-cached dimensions (> 256) and bounded COS_LUT cache eviction", () => {
    const hash = SAMPLE_HASHES[0]!;
    // Trigger > 64 unique cached dimensions to exercise FIFO eviction
    for (let dim = 2; dim <= 72; dim += 1) {
      const actual = decode(hash, dim, 4);
      const expected = refDecode(hash, dim, 4);
      expect(maxChannelDiff(actual, expected)).toBeLessThanOrEqual(1);
    }
    // Exercise uncached > 256 dimension path
    const wide = decode(hash, 300, 8);
    const wideExpected = refDecode(hash, 300, 8);
    expect(maxChannelDiff(wide, wideExpected)).toBeLessThanOrEqual(1);
  });
});

describe("decodeInto (zero-allocation buffer reuse)", () => {
  it("writes identical bytes as decode() and returns the same buffer instance", () => {
    const hash = SAMPLE_HASHES[1]!;
    const out = new Uint8ClampedArray(32 * 32 * 4);
    const returned = decodeInto(hash, 32, 32, out);
    expect(returned).toBe(out);
    expect(Array.from(out)).toEqual(Array.from(decode(hash, 32, 32)));
  });

  it("supports pooled buffers larger than target size without clobbering trailing bytes", () => {
    const sentinel = 42;
    const pool = new Uint8ClampedArray(16 * 16 * 4 + 16).fill(sentinel);
    decodeInto(SAMPLE_HASHES[0]!, 16, 16, pool);
    const expected = decode(SAMPLE_HASHES[0]!, 16, 16);
    expect(Array.from(pool.subarray(0, expected.length))).toEqual(Array.from(expected));
    for (let i = expected.length; i < pool.length; i += 1) {
      expect(pool[i]).toBe(sentinel);
    }

    // Overwrite pool with a different hash (including 1x1 fast path)
    decodeInto("000000", 16, 16, pool);
    for (let i = 0; i < 16 * 16 * 4; i += 4) {
      expect(pool[i]).toBe(0);
      expect(pool[i + 1]).toBe(0);
      expect(pool[i + 2]).toBe(0);
      expect(pool[i + 3]).toBe(255);
    }
    expect(pool[pool.length - 1]).toBe(sentinel);
  });

  it("throws ValidationError when output buffer is too small", () => {
    const tooSmall = new Uint8ClampedArray(32 * 32 * 4 - 1);
    expect(() => decodeInto(SAMPLE_HASHES[0]!, 32, 32, tooSmall)).toThrow(
      ValidationError,
    );
  });
});

describe("decodeDc and decodeDcCss", () => {
  it("extracts exact 24-bit RGB average color matching fast-blurhash", () => {
    for (const hash of SAMPLE_HASHES) {
      const [r, g, b] = decodeDc(hash);
      const expected = getBlurHashAverageColor(hash);
      expect([r, g, b]).toEqual([expected[0]! & 255, expected[1]! & 255, expected[2]! & 255]);
      expect(decodeDcCss(hash)).toBe(`rgb(${r}, ${g}, ${b})`);
    }
  });

  it("throws ValidationError on invalid blurhash strings", () => {
    expect(() => decodeDc("")).toThrow(ValidationError);
    expect(() => decodeDc("abc")).toThrow(ValidationError);
    expect(() => decodeDcCss("LEHV6nWB2yk8")).toThrow(ValidationError);
    expect(() => decodeDc("00!!!!")).toThrow(ValidationError);
  });
});

describe("isBlurhashValid and input validation", () => {
  it("agrees with official blurhash on valid hashes", () => {
    for (const hash of SAMPLE_HASHES) {
      expect(isBlurhashValid(hash)).toEqual({ result: true });
      expect(refIsBlurhashValid(hash).result).toBe(true);
    }
  });

  it("rejects malformed lengths, non-strings, invalid Base83 chars, and out-of-range headers/AC", () => {
    const invalidInputs = [
      "",
      "12345",
      "LEHV6nWB2yk8pyo0adR*.7kCMdn", // 1 char too short
      "LEHV6nWB2yk8pyo0adR*.7kCMdnj0", // 1 char too long
      "LEHV6nWB2yk8pyo0adR*.7kCMdn!", // '!' is not in Base83
      "LEHV6nWB2yk8pyo0adR*.7kCMdn ", // space is not in Base83
      "LEHV6nWB2yk8pyo0adR*.7kCMd\u00ff", // non-ASCII
      "~00000" + "00".repeat(89), // sizeFlag = 82 (numY = 10, > 9)
      "}00000" + "00".repeat(81), // sizeFlag = 81 (numY = 10, > 9)
      "100000~~", // 2x1 hash with AC = 6888 > 6858 (qR = 19)
    ];

    for (const bad of invalidInputs) {
      const res = isBlurhashValid(bad);
      expect(res.result).toBe(false);
      expect(typeof res.errorReason).toBe("string");
      expect(() => decode(bad, 4, 4)).toThrow(ValidationError);
    }

    // Runtime non-string safety
    expect(isBlurhashValid(null as unknown as string).result).toBe(false);
    expect(isBlurhashValid(undefined as unknown as string).result).toBe(false);
  });

  it("rejects invalid width, height, and punch arguments", () => {
    const hash = SAMPLE_HASHES[0]!;
    expect(() => decode(hash, 0, 16)).toThrow(ValidationError);
    expect(() => decode(hash, 16, -4)).toThrow(ValidationError);
    expect(() => decode(hash, 4.5, 4)).toThrow(ValidationError);
    expect(() => decode(hash, Number.NaN, 4)).toThrow(ValidationError);
    expect(() => decode(hash, Number.POSITIVE_INFINITY, 4)).toThrow(ValidationError);
    expect(() => decode(hash, 4, 4, 0)).toThrow(ValidationError);
    expect(() => decode(hash, 4, 4, -1)).toThrow(ValidationError);
    expect(() => decode(hash, 4, 4, Number.NaN)).toThrow(ValidationError);
    expect(() => decode(hash, 4, 4, Number.POSITIVE_INFINITY)).toThrow(ValidationError);
  });
});
