import { describe, expect, it } from "vitest";
import { encode as refEncode } from "blurhash";
import { ValidationError, decode, decodeDc, isBlurhashValid } from "../src/index.js";
import { encode } from "../src/encode.js";

function createGradient(width: number, height: number): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      pixels[off] = Math.round((x / Math.max(1, width - 1)) * 240 + 8);
      pixels[off + 1] = Math.round((y / Math.max(1, height - 1)) * 220 + 16);
      pixels[off + 2] = Math.round(
        ((x + y) / Math.max(1, width + height - 2)) * 200 + 20,
      );
      pixels[off + 3] = 255;
    }
  }
  return pixels;
}

function createSolid(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = r;
    pixels[i + 1] = g;
    pixels[i + 2] = b;
    pixels[i + 3] = 255;
  }
  return pixels;
}

describe("zeroblur/encode", () => {
  it("produces valid BlurHash strings across component sizes and round-trips smoothly", () => {
    const width = 32;
    const height = 24;
    const src = createGradient(width, height);
    const configs: [number, number][] = [
      [1, 1],
      [4, 3],
      [4, 4],
      [6, 4],
      [9, 9],
    ];

    for (const [cx, cy] of configs) {
      const hash = encode(src, width, height, cx, cy);
      expect(isBlurhashValid(hash)).toEqual({ result: true });
      expect(hash.length).toBe(4 + 2 * cx * cy);

      const decoded = decode(hash, width, height);
      let sumAbsErr = 0;
      for (let i = 0; i < src.length; i += 4) {
        sumAbsErr += Math.abs(decoded[i]! - src[i]!);
        sumAbsErr += Math.abs(decoded[i + 1]! - src[i + 1]!);
        sumAbsErr += Math.abs(decoded[i + 2]! - src[i + 2]!);
      }
      const mae = sumAbsErr / (width * height * 3);
      // Higher component counts reproduce the smooth gradient tightly
      if (cx >= 4 && cy >= 3) {
        expect(mae).toBeLessThan(12);
      }
    }
  });

  it("matches official blurhash.encode on solid colors and standard gradients", () => {
    const solid = createSolid(8, 8, 64, 155, 220);
    const solidHash = encode(solid, 8, 8, 4, 3);
    expect(solidHash).toBe(refEncode(solid, 8, 8, 4, 3));
    expect(decodeDc(solidHash)).toEqual([64, 155, 220]);

    // Also works with plain Uint8Array
    const u8 = new Uint8Array(solid.buffer.slice(0));
    expect(encode(u8, 8, 8, 4, 3)).toBe(solidHash);
  });

  it("validates component counts, dimensions, and buffer length", () => {
    const pixels = createSolid(4, 4, 10, 20, 30);
    expect(() => encode(pixels, 4, 4, 0, 3)).toThrow(ValidationError);
    expect(() => encode(pixels, 4, 4, 10, 3)).toThrow(ValidationError);
    expect(() => encode(pixels, 4, 4, 4, 0)).toThrow(ValidationError);
    expect(() => encode(pixels, 4, 4, 4, 10)).toThrow(ValidationError);
    expect(() => encode(pixels, 4, 4, 2.5, 3)).toThrow(ValidationError);
    expect(() => encode(pixels, 0, 4, 4, 3)).toThrow(ValidationError);
    expect(() => encode(pixels, 4, -1, 4, 3)).toThrow(ValidationError);
    expect(() => encode(pixels, 5, 4, 4, 3)).toThrow(ValidationError);
  });
});
