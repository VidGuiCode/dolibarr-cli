import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Only the integration suite consumes the chosen fixtures. Unit tests mock fetch.
    env: {
      DOLIBARR_TEST_FIXTURES: process.env.DOLIBARR_REPLAY || "tests/fixtures",
      DOLIBARR_REPLAY: "",
      DOLIBARR_RECORD: "",
    },
    globals: true,
    environment: "node",
  },
});
