# Contributing to zeroblur

Thank you for your interest in contributing to `zeroblur`!

## Philosophy

`zeroblur` is built around three strict invariants:

1. **Zero runtime dependencies** — never add a package to `dependencies`.
2. **Mechanical sympathy & bounded memory** — avoid per-call allocations in hot paths, keep lookup tables L1-resident, and bound all internal caches.
3. **Spec accuracy (`<= 1 LSB`)** — every optimization must preserve `maxDiff <= 1` per RGB channel against the Wolt BlurHash specification across all component sizes (`1×1`–`9×9`), resolutions, and `punch` values.

## Local Setup

Requirements: **Node.js >= 18** (or **Bun >= 1.1**).

```bash
git clone https://github.com/ZeroToil/zeroblur.git
cd zeroblur
bun install   # or: npm install
```

## Scripts

```bash
bun run typecheck   # Strict TypeScript check (tsc --noEmit)
bun run test        # Unit & parity test suite (Vitest)
bun run build       # Dual ESM + CJS + .d.ts/.d.cts build (tsup)
bun run size        # Verify minified, gzip, and brotli bundle sizes
bun run bench       # Run benchmarks on Bun
bun run bench:node  # Run benchmarks on Node.js
```

## Benchmarking Guidelines

When proposing a performance optimization:

1. Run `bun run build` before running `bun run bench` and `bun run bench:node` (benchmarks import the built `dist/` bundle via package `exports`).
2. Compare **before vs. after** on both V8 (`node`) and JSC (`bun`) if available.
3. Verify that `bun run test` (all 81 component sizes + edge cases) and `bun run size` still pass.

## Pull Requests & Commits

- Use clear, scoped [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `perf:`, `docs:`, `test:`, `chore:`).
- Keep PRs focused on a single change.
- Include unit/regression tests for any bug fix or new behavior.
- Ensure `typecheck`, `test`, `build`, and `size` all pass locally before opening a PR.
