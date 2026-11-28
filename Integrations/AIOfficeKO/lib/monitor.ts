export const slotIds = ["gpt", "pickle", "muse1", "muse2", "muse3", "muse4"] as const;
export type Slot = typeof slotIds[number];
export const museSlots = ["muse1", "muse2", "muse3", "muse4"] as const satisfies readonly Slot[];
export type MuseSlot = typeof museSlots[number];
export const museKeysBySlot: Record<MuseSlot, string> = {
  muse1: "muse-26f26f5b3c56f630f3e87b2e",
  muse2: "muse-21673375d8ee55b274a58977",
  muse3: "muse-5a131272cfd63952e3d3d20a",
  muse4: "muse-7e837aaf003e4875b98bb301",
};

export function isMuseSlot(slot: Slot): slot is MuseSlot {
  return slot !== "gpt" && slot !== "pickle";
}

export function sourceFor(slot: Slot, workspace: Workspace) {
  const account = workspace.accounts.find(entry => entry.slot === slot);
  const key = slot === "gpt" ? "codex" : isMuseSlot(slot) ? account?.syncKey ?? museKeysBySlot[slot] : null;
  return workspace.sources.find(source => source.key === key &&
    !workspace.accounts.some(entry => entry.slot !== slot && entry.syncKey === key));
}

export const slots = {
  gpt: { name: "GPT", label: "Work · Codex", url: "https://chatgpt.com/codex/settings/usage" },
  pickle: { name: "피클", label: "주간 사용량", url: "https://pickle.com/ko/" },
  muse1: { name: "뮤즈 AI", label: "계정 1", url: "https://muse.ai/" },
  muse2: { name: "뮤즈 AI", label: "계정 2", url: "https://muse.ai/" },
  muse3: { name: "뮤즈 AI", label: "계정 3", url: "https://muse.ai/" },
  muse4: { name: "뮤즈 AI", label: "계정 4", url: "https://muse.ai/" },
} satisfies Record<Slot, { name: string; label: string; url: string }>;

export const taskStates = { doing: "진행 중", waiting: "대기", done: "완료" } as const;
export type TaskState = keyof typeof taskStates;
export type Task = { id: string; slot: Slot; title: string; state: TaskState; updated: number; revision: number };
export type QuotaWindow = { kind: "session" | "weekly" | "other"; used: number; reset: number | null };
export type Source = { key: string; seen: number; windows: QuotaWindow[] };
export type Account = {
  slot: Slot; label: string; syncKey: string | null; used: number | null; reset: number | null; observed: number | null;
};
export type Workspace = { accounts: Account[]; tasks: Task[]; sources: Source[]; devices: Device[]; deviceReady: boolean };

export const kstDate = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "short"
});
export const kstTime = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", hourCycle: "h23"
});

export type RuntimeTask = { id: string; title: string; state: "doing" | "approval" };
export type Device = { id: string; name: string; lastSeen: number | null; tasksSeen: number | null; tasks: RuntimeTask[] };
export const staleAfterMs = 15 * 60_000;

const pacific = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit",
});
const pacificClock = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", hour: "2-digit", hourCycle: "h23",
});

// Pickle resets at 04:00 Pacific every Monday. At 12:00 UTC on Monday
// Pacific local time is 04:00 (standard) or 05:00 (daylight).
export function nextPickleReset(from: number) {
  const parts = new Map(pacific.formatToParts(from).map(part => [part.type, part.value]));
  const localDate = new Date(Date.UTC(Number(parts.get("year")), Number(parts.get("month")) - 1, Number(parts.get("day"))));
  localDate.setUTCDate(localDate.getUTCDate() + (8 - localDate.getUTCDay()) % 7);
  const monday = (day: Date) => {
    const noon = day.getTime() + 12 * 3600_000;
    return noon + (4 - Number(pacificClock.format(noon))) * 3600_000;
  };
  const next = monday(localDate);
  if (next > from) return next;
  localDate.setUTCDate(localDate.getUTCDate() + 7);
  return monday(localDate);
}
