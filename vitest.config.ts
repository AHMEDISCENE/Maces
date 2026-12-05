import { defineConfig } from "vitest/config";

// Database tests share one throwaway database, so test files run one after another.
export default defineConfig({ test: { fileParallelism: false } });
