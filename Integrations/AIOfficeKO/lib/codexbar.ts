/*
 * Ported quota rendering and severity from CodexBar's CLIServeWebUI+HTML.swift.
 * Copyright (c) 2026 Peter Steinberger. MIT. See vendor/CodexBar/LICENSE.
 * Upstream blob 0daa065b6dc7da9456a4753f4cfee679d3cb9bfe.
 */
import type { MuseSlot, QuotaWindow, Source } from "./monitor";

type JsonObject = Record<string, unknown>;

function asObject(value: unknown): JsonObject | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as JsonObject : null;
}

function parseDate(value: unknown): number | null {
  const milliseconds = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(milliseconds) && milliseconds >= 1_500_000_000_000 && milliseconds <= 4_102_444_800_000 ? milliseconds : null;
}

function isPercent(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

function readWindows(value: unknown): QuotaWindow[] {
  if (!Array.isArray(value)) return [];
  const windows: QuotaWindow[] = [];
  for (const raw of value) {
    const item = asObject(raw);
    // Upstream marks provider windows that should be hidden with idle: true.
    if (!item || item.idle === true) continue;
    const used = isPercent(item.usedPercent) ? item.usedPercent :
      isPercent(item.remainingPercent) ? 100 - item.remainingPercent : null;
    if (used === null) continue;
    const kind = item.kind === "session" || item.kind === "weekly" ? item.kind : "other";
    windows.push({ kind, used, reset: parseDate(item.resetAt) });
  }
  return windows.slice(0, 8);
}

export function remaining(usedPercent: number) {
  return Math.min(100, Math.max(0, 100 - usedPercent));
}

export function quotaLevel(usedPercent: number) {
  if (usedPercent >= 95) return "critical";
  if (usedPercent >= 80) return "warning";
  return "ok";
}

async function museKey(id: string) {
  if (/^monitor-muse-[0-9a-f]{24}$/.test(id)) return id.slice(8);
  const buffer = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`museai:${id}`));
  return "muse-" + Array.from(new Uint8Array(buffer).slice(0, 12), b => b.toString(16).padStart(2, "0")).join("");
}

export async function museSlotKey(slot: MuseSlot) {
  return museKey(`local-muse-${slot.slice(4)}`);
}

export async function projectSnapshot(value: unknown, selectedMuseSlot?: MuseSlot): Promise<Source[]> {
  const snapshot = asObject(value);
  if (!snapshot || snapshot.schemaVersion !== 1 || !Array.isArray(snapshot.providers)) {
    throw new Error("CodexBar Dashboard v1 JSON 파일인지 확인해주세요.");
  }
  const generated = parseDate(snapshot.generatedAt);
  if (generated === null || generated > Date.now() + 600_000) throw new Error("스냅샷 생성 시간이 올바르지 않습니다.");
  const sources = new Map<string, Source>();
  function add(key: string, row: JsonObject, expected?: "weekly") {
    if (row.error) return;
    let windows = readWindows(row.windows);
    if (expected === "weekly") {
      // CodexBar's Muse provider puts its 7-day quota in the primary (session) window.
      const weekly = windows.find(window => window.kind === "weekly") ?? windows.find(window => window.kind === "session");
      windows = weekly ? [{ ...weekly, kind: "weekly" }] : [];
    }
    if (!windows.length) return;
    const seen = parseDate(row.updatedAt) ?? parseDate(row.usageUpdatedAt) ?? generated!;
    if (seen > Date.now() + 600_000) return;
    const previous = sources.get(key);
    if (!previous || seen >= previous.seen) sources.set(key, { key, seen, windows });
  }
  const providers = snapshot.providers.slice(0, 100).map(asObject);
  const singleMuseProvider = providers.filter(provider => provider?.id === "museai").length === 1;
  for (const provider of providers) {
    if (provider?.id === "codex") {
      const accounts = Array.isArray(provider.accounts) ? provider.accounts : [];
      const selected = accounts.map(asObject).find(account => account?.active === true);
      add("codex", selected ?? provider);
    } else if (provider?.id === "museai") {
      const accounts = Array.isArray(provider.accounts) ? provider.accounts : [];
      if (singleMuseProvider && selectedMuseSlot && accounts.length <= 1) {
        const account = accounts.length ? asObject(accounts[0]) : provider;
        if (account) add(await museSlotKey(selectedMuseSlot), account, "weekly");
        continue;
      }
      for (const rawAccount of accounts.slice(0, 24)) {
        const account = asObject(rawAccount);
        if (!account || typeof account.id !== "string" || !account.id || account.id.length > 256) continue;
        add(await museKey(account.id), account, "weekly");
      }
    }
  }
  if (!sources.size) throw new Error("GPT 사용량 또는 계정이 구분된 뮤즈 AI 사용량이 없습니다. 연결 방법을 확인해주세요.");
  return [...sources.values()];
}
