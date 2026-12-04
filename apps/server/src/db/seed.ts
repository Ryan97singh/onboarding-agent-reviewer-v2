/**
 * Seed the five synthetic cases. Idempotent: re-running upserts by id.
 *   pnpm --filter @ocr/server seed           # upsert cases
 *   pnpm --filter @ocr/server seed --reset   # delete the db file first
 */
import { existsSync, rmSync } from "node:fs";
import { SEED_CASE_LIST } from "@ocr/shared";
import { DEFAULT_DB_PATH, openDb } from "./db";
import { Repo } from "./repo";

export function seed(repo: Repo): number {
  repo.transaction(() => {
    for (const c of SEED_CASE_LIST) repo.upsertCase(c);
  });
  return SEED_CASE_LIST.length;
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const path = process.env.DB_PATH ?? DEFAULT_DB_PATH;
  if (process.argv.includes("--reset")) {
    for (const f of [path, `${path}-wal`, `${path}-shm`]) if (existsSync(f)) rmSync(f);
    console.log(`[seed] reset ${path}`);
  }
  const db = openDb(path);
  const n = seed(new Repo(db));
  const total = (db.prepare("SELECT COUNT(*) AS n FROM cases").get() as { n: number }).n;
  db.close();
  console.log(`[seed] upserted ${n} synthetic cases into ${path} (${total} total)`);
}
