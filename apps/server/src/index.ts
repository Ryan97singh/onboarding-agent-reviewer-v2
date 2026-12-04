import { APP_NAME } from "@ocr/shared";
import { openDb } from "./db/db";
import { Repo } from "./db/repo";
import { seed } from "./db/seed";
import { MockLlm } from "./llm/MockLlm";
import { Supervisor } from "./supervisor/Supervisor";
import { ActionExecutor } from "./actions/ActionExecutor";
import { policyRouter } from "./workflow/policyRouter";
import { transitionWithAudit } from "./workflow/transition";
import { createApp } from "./app";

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
const executor = new ActionExecutor(repo);
const supervisor = new Supervisor({ repo, llm, router: policyRouter(repo, executor) });
const app = createApp({ repo, supervisor, executor });

const port = Number(process.env.PORT ?? 4000);
app.listen(port, () => {
  console.log(`[server] ${APP_NAME} listening on http://localhost:${port} (llm: ${llm.model})`);
});
