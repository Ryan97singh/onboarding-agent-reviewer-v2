import express from "express";
import { APP_NAME } from "@ocr/shared";

const app = express();
app.use(express.json());

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, app: APP_NAME });
});

const port = Number(process.env.PORT ?? 4000);
app.listen(port, () => {
  console.log(`[server] ${APP_NAME} listening on http://localhost:${port}`);
});
