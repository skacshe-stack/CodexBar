import { env } from "cloudflare:workers";
import { z } from "zod";
import { projectSnapshot } from "@/lib/codexbar";
import { deviceKeyHash, monitorTransport, sourceWrites } from "@/lib/monitor-sync";
import type { Source } from "@/lib/monitor";

export const dynamic = "force-dynamic";

const keyPattern = /^[0-9a-f-]{36}\.[0-9a-f]{64}$/;
const task = z.object({
  id: z.string().regex(/^[0-9a-f]{24}$/),
  title: z.string().trim().min(1).max(100),
  state: z.enum(["doing", "approval"]),
});
const intake = z.object({
  snapshot: z.unknown().optional(),
  tasks: z.array(task).max(30).optional(),
}).refine(input => input.snapshot !== undefined || input.tasks !== undefined);

function reply(payload: unknown, status = 200) {
  return Response.json(payload, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const db = env.DB;
  if (!db || !monitorTransport(env)) return reply({ error: "PC 자동 동기화를 준비하고 있습니다." }, 503);
  const user = request.headers.get("oai-authenticated-user-id");
  const from = request.headers.get("origin");
  const deviceKey = request.headers.get("authorization");
  if (deviceKey) return ingest(request, db, deviceKey);
  if (!user || from !== new URL(request.url).origin) return reply({ error: "로그인한 대시보드에서 파일을 발급해주세요." }, 403);
  if (Number(request.headers.get("content-length")) > 2048) return reply({ error: "기기 이름이 너무 깁니다." }, 413);

  try {
    const input = await request.text();
    if (input.length > 2048) return reply({ error: "기기 이름이 너무 깁니다." }, 413);
    const rawName = new URLSearchParams(input).get("name");
    const name = typeof rawName === "string" && rawName.trim() ? rawName.trim().slice(0, 32) : "내 PC";
    const id = crypto.randomUUID();
    const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
    const key = `${id}.${secret}`;
    const result = await db.prepare(`INSERT INTO monitor_devices (id,user_id,key_hash,name,created)
      SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM monitor_devices WHERE user_id=?) < 8`)
      .bind(id, user, await deviceKeyHash(key), name, Date.now(), user).run();
    if (!result.meta.changes) return reply({ error: "등록한 PC는 최대 8개입니다. 사용하지 않는 연결을 해제해주세요." }, 409);
    return new Response(JSON.stringify({
      version: 1, origin: new URL(request.url).origin, transport: monitorTransport(env), key,
    }), { headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": 'attachment; filename="AI_MONITOR_PC.json"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    } });
  } catch { return reply({ error: "PC 연결 파일을 발급하지 못했습니다." }, 503); }
}

async function ingest(request: Request, db: D1Database, auth: string) {
  const key = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!keyPattern.test(key)) return reply({ error: "등록된 PC 연결이 필요합니다." }, 401);
  const id = key.slice(0, 36);
  if (Number(request.headers.get("content-length")) > 48_000) return reply({ error: "전송 파일이 너무 큽니다." }, 413);

  try {
    const hash = await deviceKeyHash(key);
    const owner = await db.prepare("SELECT user_id AS user FROM monitor_devices WHERE id=? AND key_hash=?")
      .bind(id, hash).first<{ user: string }>();
    if (!owner) return reply({ error: "PC 연결이 없거나 해제되었습니다." }, 401);
    const raw = await request.text();
    if (raw.length > 48_000) return reply({ error: "전송 파일이 너무 큽니다." }, 413);
    let parsed;
    try { parsed = intake.safeParse(JSON.parse(raw)); } catch { return reply({ error: "전송 형식이 올바르지 않습니다." }, 400); }
    if (!parsed.success) return reply({ error: "전송 형식이 올바르지 않습니다." }, 400);
    const data = parsed.data;
    let sources: Source[] = [];
    if (data.snapshot !== undefined) {
      try { sources = await projectSnapshot(data.snapshot); }
      catch { if (data.tasks === undefined) return reply({ error: "보낼 수 있는 사용량이 없습니다." }, 400); }
    }
    const now = Date.now();
    const checkedTasks = data.tasks === undefined ? null : JSON.stringify([...new Map(data.tasks.map(t => [t.id, t])).values()]);
    const results = await db.batch([
      db.prepare(`UPDATE monitor_devices SET last_seen=?,tasks_seen=CASE WHEN ? IS NULL THEN tasks_seen ELSE ? END,
        active_tasks=COALESCE(?,active_tasks) WHERE id=? AND key_hash=?`)
        .bind(now, checkedTasks, now, checkedTasks, id, hash),
      ...sourceWrites(db, owner.user, sources, id),
    ]);
    if (!results[0]?.meta.changes) return reply({ error: "PC 연결이 해제되었습니다." }, 401);
    return reply({ received: now, sources: sources.length, tasks: data.tasks?.length ?? null });
  } catch { return reply({ error: "동기화 서버에서 저장하지 못했습니다." }, 503); }
}
