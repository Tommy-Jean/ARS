import { defineConfig } from "vitest/config";

// `npm test`: fast unit tests. `npm run test:voice`: loads the real voice and speech
// models (needs `npm run models` first), used in CI.
export default defineConfig({
  test: {
    include: process.env.VOICE_SMOKE ? ["tests-voice/**/*.test.ts"] : ["tests/**/*.test.ts"],
    testTimeout: process.env.VOICE_SMOKE ? 300_000 : 5_000,
  },
});
