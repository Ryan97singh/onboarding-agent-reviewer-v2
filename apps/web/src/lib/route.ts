import { useCallback, useEffect, useState } from "react";

/** Selection lives in the URL hash (#/cases/:caseId/runs/:runId) so it is linkable and back-button friendly. */
export interface Route {
  caseId: string | null;
  runId: string | null;
}

function parse(hash: string): Route {
  const m = hash.match(/^#\/cases\/([^/]+)(?:\/runs\/([^/]+))?/);
  return { caseId: m?.[1] ? decodeURIComponent(m[1]) : null, runId: m?.[2] ? decodeURIComponent(m[2]) : null };
}

export function toHash({ caseId, runId }: Route): string {
  if (!caseId) return "#/";
  return `#/cases/${encodeURIComponent(caseId)}${runId ? `/runs/${encodeURIComponent(runId)}` : ""}`;
}

export function useRoute(): [Route, (r: Route, opts?: { replace?: boolean }) => void] {
  const [route, setRoute] = useState(() => parse(window.location.hash));
  useEffect(() => {
    const onHash = () => setRoute(parse(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const navigate = useCallback((r: Route, opts?: { replace?: boolean }) => {
    const hash = toHash(r);
    if (hash === window.location.hash) return;
    if (opts?.replace) {
      window.history.replaceState(null, "", hash);
      setRoute(parse(hash));
    } else {
      window.location.hash = hash;
    }
  }, []);
  return [route, navigate];
}
