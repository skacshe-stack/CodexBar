import { env } from "cloudflare:workers";
import { z } from "zod";
import { nextPickleReset, slotIds } from "@/lib/monitor";
import type { Account, Device, QuotaWindow, RuntimeTask, Task } from "@/lib/monitor";

import { monitorTransport, sourceWrites } from "@/lib/monitor-sync";

export const dynamic = "force-dynamic";
const date = z.number().int().min(1_500_000_000_000).max(4_102_444_800_000);
const slot = z.enum(slotIds);
const sourceKey = z.string().regex(/^(codex|muse-[0-9a-f]{24})$/);
const quota = z.object({ kind: z.enum(["session","weekly","other"]), used: z.number().min(0).max(100), reset: date.nullable() });
const id = z.string().uuid();
const draft = z.object({ slot, title: z.string().trim().min(1).max(100), state: z.enum(["doing", "waiting", "done"]) });
const requestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("import"), sources: z.array(z.object({ key: sourceKey, seen: date, windows: z.array(quota).min(1).max(8) })).min(1).max(25) }),
  z.object({ action: z.literal("account"), slot, label: z.string().trim().max(32), syncKey: sourceKey.nullable(), used: z.number().min(0).max(100).nullable(), reset: date.nullable() }),
  z.object({ action: z.literal("device-remove"), id }),
  draft.extend({ action: z.literal("task-create"), id }),
  draft.extend({ action: z.literal("task-update"), id, revision: z.number().int().nonnegative() }),
]);

function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
}
const fail = (error: string, status: number) => json({ error }, status);

export async function GET(request: Request) {
  const user = request.headers.get("oai-authenticated-user-id");
  if (!user) return fail("ChatGPT 계정으로 로그인해주세요.", 401);
  const db = env.DB;
  if (!db) return fail("저장소를 준비하고 있습니다.", 503);
  try {
    const [accounts, tasks, sources, devices] = await db.batch([
      db.prepare("SELECT slot,label,syncKey,used,reset,observed FROM monitor_accounts WHERE user_id=?").bind(user),
      db.prepare(`SELECT id,slot,title,state,updated,revision FROM monitor_tasks WHERE user_id=?
        ORDER BY CASE state WHEN 'doing' THEN 0 WHEN 'waiting' THEN 1 ELSE 2 END, updated DESC LIMIT 100`).bind(user),
      db.prepare("SELECT source_key AS key,seen,windows FROM monitor_sources WHERE user_id=? ORDER BY seen DESC LIMIT 100").bind(user),
      db.prepare("SELECT id,name,last_seen AS lastSeen,tasks_seen AS tasksSeen,active_tasks FROM monitor_devices WHERE user_id=? ORDER BY created DESC").bind(user),
    ]);
    return json({
      accounts: accounts.results as Account[],
      tasks: tasks.results as Task[],
      deviceReady: !!monitorTransport(env),
      devices: (devices.results as (Omit<Device, "tasks"> & { active_tasks: string | null })[]).map(({ active_tasks, ...device }) =>
        ({ ...device, tasks: active_tasks ? JSON.parse(active_tasks) as RuntimeTask[] : [] })),
      sources: (sources.results as { key: string; seen: number; windows: string }[]).map(row =>
        ({ key: row.key, seen: row.seen, windows: JSON.parse(row.windows) as QuotaWindow[] })),
    });
  } catch { return fail("저장된 정보를 불러오지 못했습니다.", 503); }
}

export async function POST(request: Request) {
  const user = request.headers.get("oai-authenticated-user-id");
  if (!user) return fail("ChatGPT 계정으로 로그인해주세요.", 401);
  if (request.headers.get("origin") !== new URL(request.url).origin) return fail("요청 출처를 확인해주세요.", 403);
  const db = env.DB;
  if (!db) return fail("저장소를 준비하고 있습니다.", 503);
  if (Number(request.headers.get("content-length")) > 32_768) return fail("입력 한도를 초과했습니다.", 413);
  let action;
  try {
    const raw = await request.text();
    if (raw.length > 32_768) return fail("입력 한도를 초과했습니다.", 413);
    action = requestSchema.safeParse(JSON.parse(raw));
  } catch { return fail("요청 형식을 확인해주세요.", 400); }
  if (!action.success) return fail("입력값을 확인해주세요.", 400);
  const data = action.data;
  const now = Date.now();
  try {
    if (data.action === "import") {
      if (data.sources.some(source => source.seen > now + 600_000)) return fail("파일의 관측 시간을 확인해주세요.", 400);
      await db.batch(sourceWrites(db, user, data.sources));
      return json({ saved: true });
    }
    if (data.action === "device-remove") {
      await db.prepare("DELETE FROM monitor_devices WHERE user_id=? AND id=?").bind(user, data.id).run();
      return json({ saved: true });
    }
    if (data.action === "account") {
      if (data.syncKey && (!data.slot.startsWith("muse") || !data.syncKey.startsWith("muse-"))) {
        return fail("뮤즈 계정에 연결할 데이터를 확인해주세요.", 400);
      }
      const reset = data.slot === "pickle" && data.used !== null && data.reset === null ? nextPickleReset(now) : data.reset;
      const result = await db.prepare(`INSERT INTO monitor_accounts (user_id,slot,label,syncKey,used,reset,observed)
        SELECT ?,?,?,?,?,?,? WHERE (? IS NULL OR EXISTS (SELECT 1 FROM monitor_sources WHERE user_id=? AND source_key=?))
        AND NOT EXISTS (SELECT 1 FROM monitor_accounts WHERE user_id=? AND slot<>? AND syncKey=?)
        ON CONFLICT(user_id,slot) DO UPDATE SET label=excluded.label,syncKey=excluded.syncKey,used=excluded.used,
          reset=excluded.reset,observed=CASE WHEN excluded.used IS NULL THEN NULL
            WHEN excluded.slot <> 'pickle' AND monitor_accounts.used IS excluded.used AND monitor_accounts.reset IS excluded.reset
            THEN monitor_accounts.observed ELSE excluded.observed END`)
        .bind(user,data.slot,data.label,data.syncKey,data.used,reset,data.used === null ? null : now,
          data.syncKey,user,data.syncKey,user,data.slot,data.syncKey).run();
      return result.meta.changes ? json({ saved: true }) : fail("이 연결을 사용할 수 없거나 다른 계정에 이미 연결되어 있습니다.", 409);
    }
    if (data.action === "task-create") {
      await db.prepare(`INSERT INTO monitor_tasks (user_id,id,slot,title,state,updated) VALUES (?,?,?,?,?,?)
        ON CONFLICT(user_id,id) DO NOTHING`).bind(user,data.id,data.slot,data.title,data.state,now).run();
      return json({ saved: true }, 201);
    }
    const updated = await db.prepare(`UPDATE monitor_tasks SET slot=?,title=?,state=?,updated=?,revision=revision+1
      WHERE user_id=? AND id=? AND revision=?`).bind(data.slot,data.title,data.state,now,user,data.id,data.revision).run();
    return updated.meta.changes ? json({ saved: true }) : fail("업무가 변경되었습니다. 페이지를 새로고침해주세요.", 409);
  } catch { return fail("저장에 실패했습니다. 잠시 후 다시 시도해주세요.", 503); }
}
