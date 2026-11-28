import type { Source } from "./monitor";

export async function deviceKeyHash(key: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, "0")).join("");
}

export const monitorTransport = (bindings: Cloudflare.Env) =>
  (bindings as Cloudflare.Env & { AI_MONITOR_DEVICE_GATE?: string }).AI_MONITOR_DEVICE_GATE ?? "";

// Blank values and failed account rows are omitted by the normalizer so the last
// valid sample for an account is retained. An old collector cannot replace it.
export function sourceWrites(db: D1Database, user: string, sources: Source[], device?: string) {
  return [...new Map(sources.map(source => [source.key, source])).values()].map(source =>
    db.prepare(`INSERT INTO monitor_sources (user_id,source_key,seen,windows)
      SELECT ?,?,?,? WHERE (? IS NULL OR EXISTS (SELECT 1 FROM monitor_devices WHERE id=? AND user_id=?))
      ON CONFLICT(user_id,source_key) DO UPDATE SET seen=excluded.seen,windows=excluded.windows
      WHERE excluded.seen >= monitor_sources.seen`)
      .bind(user, source.key, source.seen, JSON.stringify(source.windows), device ?? null, device ?? null, user));
}
