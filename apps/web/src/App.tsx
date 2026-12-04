import { useEffect, useState } from "react";
import { APP_NAME } from "@ocr/shared";

export function App() {
  const [health, setHealth] = useState<string>("checking…");

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then((d: { ok: boolean }) => setHealth(d.ok ? "server ok" : "server error"))
      .catch(() => setHealth("server unreachable"));
  }, []);

  return (
    <main style={{ fontFamily: "system-ui", padding: 24 }}>
      <h1>{APP_NAME}</h1>
      <p>{health}</p>
    </main>
  );
}
