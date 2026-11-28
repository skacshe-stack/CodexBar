import assert from "node:assert/strict";
import test from "node:test";
import { museSlotKey, projectSnapshot } from "../lib/codexbar.ts";
import { nextPickleReset, sourceFor } from "../lib/monitor.ts";

const now = "2026-11-28T08:00:00Z";
const resetAt = "2026-11-30T12:00:00Z";
const snapshot = (...providers) => ({ schemaVersion: 1, generatedAt: now, providers });
const muse = (accounts) => ({ id: "museai", accounts });
const account = (id, usedPercent) => ({
  id, windows: [{ kind: "session", label: "Weekly", usedPercent, resetAt }],
});

test("reads four upstream Muse session windows as weekly without depending on account order", async () => {
  const accounts = [account("a", 0), account("b", 35), account("c", 52), account("d", 95)];
  const normal = await projectSnapshot(snapshot(muse(accounts)));
  const reversed = await projectSnapshot(snapshot(muse([...accounts].reverse())));
  assert.deepEqual([...normal].sort((a, b) => a.key.localeCompare(b.key)),
    [...reversed].sort((a, b) => a.key.localeCompare(b.key)));
  assert.deepEqual(normal.map(source => source.windows[0].used), [0, 35, 52, 95]);
  assert.ok(normal.every(source => source.windows[0].kind === "weekly" && source.windows[0].reset === Date.parse(resetAt)));
});

test("skips a failed Muse account without dropping valid Muse or GPT samples", async () => {
  const sources = await projectSnapshot(snapshot(muse([
    { ...account("first", 43), error: true }, account("second", 0),
  ]), { id: "codex", windows: [{ kind: "session", usedPercent: 67 }] }));
  assert.equal(sources.length, 2);
  assert.equal(sources[0].windows[0].used, 0);
  assert.equal(sources[1].key, "codex");
  assert.equal(sources[1].windows[0].kind, "session");
});

test("assigns an unlabelled Muse file only to the explicitly chosen account", async () => {
  const value = snapshot({ id: "museai", windows: account("", 42).windows });
  await assert.rejects(projectSnapshot(value));
  const rows = await projectSnapshot(value, "muse3");
  assert.equal(rows[0].key, await museSlotKey("muse3"));
  assert.equal(rows[0].key, "muse-5a131272cfd63952e3d3d20a");
});

test("Pickle resets on Monday at 04:00 Pacific across daylight-saving changes", () => {
  for (const [from, expected] of [
    ["2026-11-28T00:00:00Z", "2026-11-30T12:00:00.000Z"],
    ["2026-06-28T23:30:00Z", "2026-06-29T11:00:00.000Z"],
    ["2026-03-08T08:00:00Z", "2026-03-09T11:00:00.000Z"],
    ["2026-11-30T12:00:00Z", "2026-12-07T12:00:00.000Z"],
  ]) assert.equal(new Date(nextPickleReset(Date.parse(from))).toISOString(), expected);
});

test("keeps explicit Muse numbering for a single account and preserves all IDs in a multi-account file", async () => {
  const selected = await projectSnapshot(snapshot(muse([account("account-a", 37)])), "muse2");
  assert.equal(selected[0].key, await museSlotKey("muse2"));
  assert.equal(selected[0].windows[0].used, 37);

  const multi = snapshot(muse([account("account-a", 37), account("account-b", 82)]));
  assert.deepEqual(await projectSnapshot(multi, "muse2"), await projectSnapshot(multi));
  const multiProvider = snapshot(muse([account("account-a", 37)]), muse([account("account-b", 82)]));
  assert.deepEqual(await projectSnapshot(multiProvider, "muse2"), await projectSnapshot(multiProvider));
});

test("still shows the fixed Muse feed after the card alias was saved without a manual mapping", async () => {
  const [fixed] = await projectSnapshot(snapshot(muse([account("account-a", 37)])), "muse2");
  const saved = { slot: "muse2", label: "영상", syncKey: null, used: null, reset: null, observed: null };
  const workspace = { sources: [fixed], accounts: [saved] };
  assert.deepEqual(sourceFor("muse2", workspace), fixed);
  assert.equal(sourceFor("muse1", workspace), undefined);

  const [linked] = await projectSnapshot(snapshot(muse([account("account-b", 82)])));
  workspace.sources.push(linked);
  workspace.accounts[0] = { ...saved, syncKey: linked.key };
  assert.deepEqual(sourceFor("muse2", workspace), linked);
});
