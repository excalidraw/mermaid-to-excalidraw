/// <reference types="vitest" />
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "jsdom",
    exclude: [...configDefaults.exclude, "visual-tests/**"],
    // The round-trip tests convert skeletons with Excalidraw itself, whose ESM
    // build imports roughjs without file extensions
    server: { deps: { inline: ["@excalidraw/excalidraw"] } },
    coverage: {
      reporter: ["text", "json-summary", "json", "html", "lcovonly"],
    },
  },
});
