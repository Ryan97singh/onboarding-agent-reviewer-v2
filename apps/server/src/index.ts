import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { APP_NAME } from "@ocr/shared";
import { openDb } from "./db/db";
import { Repo } from "./db/repo";
import { seed } from "./db/seed";
import { MockLlm } from "./llm/MockLlm";
import { createWorkflow } from "./workflow/createWorkflow";
import { transitionWithAudit } from "./workflow/transition";
import { createApp } from "./app";

// Optional repo-root .env (see .env.example). Real environment variables win.
const envFile = fileURLToPath(new URL("../../../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const repo = new Repo(openDb());

if (repo.listCases().length === 0) {
  console.log(`[server] empty database: seeded ${seed(repo)} synthetic cases`);
}

// Runs execute in-process; any left CREATED/RUNNING by a restart can't finish.
for (const state of ["CREATED", "RUNNING"] as const) {
  for (const run of repo.listRuns({ state })) {
    transitionWithAudit(repo, run.id, "FAILED", "server", "Interrupted by server restart", "Interrupted by server restart");
    console.warn(`[server] marked interrupted run ${run.id} as FAILED`);
  }
}

const llm = new MockLlm({ latencyMs: Number(process.env.MOCK_LLM_LATENCY_MS ?? 150) });
const { supervisor, executor } = createWorkflow(repo, llm);
const app = createApp({ repo, supervisor, executor });

const port = Number(process.env.PORT ?? 4000);
app.listen(port, () => {
  console.log(`[server] ${APP_NAME} listening on http://localhost:${port} (llm: ${llm.model})`);
});
