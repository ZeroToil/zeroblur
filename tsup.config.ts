import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    encode: "src/encode.ts",
  },
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  minify: true,
  splitting: false,
  treeshake: true,
  sourcemap: false,
  target: "es2022",
  outExtension({ format }) {
    return {
      js: format === "esm" ? ".mjs" : ".cjs",
    };
  },
});
