# Onboarding Case Reviewer

Multi-agent onboarding case review (synthetic data only).

- `packages/shared`: TS types + Zod schemas
- `apps/server`: Express + TS, SQLite via `node:sqlite` (Node >= 22.5)
- `apps/web`: Vite + React + TS

```sh
pnpm install
pnpm dev        # server :4000 + web :5199 (proxies /api)
pnpm typecheck
```
