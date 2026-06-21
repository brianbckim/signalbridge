import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts"],
    exclude: ["**/*.e2e.test.ts", "**/node_modules/**", "**/dist/**"],
    testTimeout: 30_000
  }
});
