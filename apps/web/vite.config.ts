import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// Read the repo-root .env so the proxy follows the API server's PORT.
const root = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, root, ""), ...process.env };
  return {
    plugins: [react()],
    server: {
      port: Number(env.WEB_PORT ?? 5199),
      strictPort: true,
      proxy: { "/api": `http://localhost:${env.PORT ?? 4000}` },
    },
  };
});
