# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-12

### Added
- Initial release of `zeroblur` — zero-dependency, zero-allocation BlurHash decoder and optional tree-shakeable encoder.
- L1-cache-resident lookup tables (`Int8Array(128)` Base83 LUT, `Float32Array(256)` sRGB→linear LUT, `Float32Array(19)` AC quantization LUT, `Uint8Array(4096)` linear→sRGB LUT), bounded cosine cache (`COS_LUT`), and reusable module-scoped scratch buffers (`COLOR_SCRATCH`, `ROW_SCRATCH`).
- Separable 2-pass inverse DCT with a register-hoisted fast path for `4×N` component grids.
- Public decoder API: `decode`, `decodeInto`, `decodeDc`, `decodeDcCss`, `isBlurhashValid`, and `ValidationError`.
- Optional subpath export `zeroblur/encode` with LUT-accelerated separable 2-pass `encode()`.
- Dual ESM (`.mjs`) and CJS (`.cjs`) builds with full TypeScript `.d.ts` / `.d.cts` declarations and `"sideEffects": false`.
- Parity test suite verifying `maxDiff <= 1` across all 81 component grid sizes (`1×1`–`9×9`), resolutions, and `punch` values.
- Apples-to-apples and fast-path benchmark suite comparing `zeroblur`, `blurhash`, and `fast-blurhash`.
