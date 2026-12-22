import { defineConfig } from "@playwright/test";

// Starts the real engine on freshly generated synthetic statements, with a pretend bank feed (tests/fake_plaid.py),
// and the web app in front of it.
const PYTHON = process.env.PYTHON ?? "python3";
const API = "http://127.0.0.1:8610";
const TODAY = "2026-07-02";
const env = { LEDGER_STATEMENTS_DIR: "sample/e2e/Statements", LEDGER_DB: "sample/e2e/ledger.db", LEDGER_TODAY: TODAY, LEDGER_API_PORT: "8610" };

export default defineConfig({
  testDir: "tests",
  workers: 1,
  timeout: 60_000,
  use: { baseURL: "http://127.0.0.1:3110", viewport: { width: 1280, height: 900 } },
  webServer: [
    {
      command: `rm -rf sample/e2e && ${PYTHON} -m engine.sample sample/e2e/Statements && ${PYTHON} -m engine.ingest && ${PYTHON} -m engine.intel.categorize --no-local && ${PYTHON} -m tests.fake_plaid`,
      cwd: "..",
      env,
      url: `${API}/api/health`,
      timeout: 60_000,
    },
    {
      command: "npx next dev -H 127.0.0.1 -p 3110",
      env: { LEDGER_API_ORIGIN: API, NEXT_PUBLIC_TODAY: TODAY, NEXT_PUBLIC_SAMPLE: "1", NEXT_TELEMETRY_DISABLED: "1" },
      url: "http://127.0.0.1:3110",
      timeout: 60_000,
    },
  ],
});
