import path from "node:path";
import { defineConfig } from "vitest/config";

// Mirrors the "@/*" path alias from tsconfig.json so route modules can be imported in tests.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname) } },
});
