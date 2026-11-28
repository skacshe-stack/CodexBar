"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Activity, Bot, Check, CircleDot, Clock3, Ellipsis, FlaskConical, FolderSync, Gauge, Link2, ListChecks, Plus, Sparkles, X } from "lucide-react";
import { projectSnapshot, quotaLevel, remaining } from "@/lib/codexbar";
import { kstDate, kstTime, isMuseSlot, museKeysBySlot, museSlots, nextPickleReset, slotIds, slots, sourceFor, staleAfterMs, taskStates } from "@/lib/monitor";
import type { Account, MuseSlot, QuotaWindow, Source, Slot, Task, TaskState, Workspace } from "@/lib/monitor";

type LocalHandle = { getFile(): Promise<File> };
type FilePicker = Window & { showOpenFilePicker?: (options: object) => Promise<LocalHandle[]> };
type Panel = { type: "account"; slot: Slot } | { type: "task"; task?: Task; slot?: Slot } | { type: "sync" };
const blank: Workspace = { accounts: [], tasks: [], sources: [], devices: [], deviceReady: false };
const repo = "https://github.com/skacshe-stack/CodexBar/tree/ai-office-ko";
const digits = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 1 });
function recordName(slot: Slot, accounts: Account[]) {
  const name = accounts.find(entry => entry.slot === slot)?.label || slots[slot].label;
  return slot.startsWith("muse") ? name : slots[slot].name;
}

async function api<T>(payload?: object): Promise<T> {
  const res = await fetch("/api/monitor", payload ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  } : { cache: "no-store" });
  const body = await res.json() as T & { error?: string };
  if (!res.ok) throw new Error(body.error || "요청을 완료하지 못했습니다.");
  return body;
}

export default function Monitor({ signedIn, signIn }: { signedIn: boolean; signIn: string }) {
  const [workspace, setWorkspace] = useState(blank);
  const [loading, setLoading] = useState(signedIn);
  const [error, setError] = useState("");
  const [syncError, setSyncError] = useState("");
  const [notice, setNotice] = useState("");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [taskSlot, setTaskSlot] = useState<Slot | "">("");
  const [busyTask, setBusyTask] = useState<string | null>(null);
  const [watching, setWatching] = useState(false);
  const [clock, setClock] = useState<number | null>(null);
  const handle = useRef<{ file: LocalHandle; slot?: MuseSlot } | null>(null);
  const lastFile = useRef("");
  const reading = useRef(false);
  const readVersion = useRef(0);

  const load = useCallback(async () => {
    if (!signedIn) return;
    const seq = ++readVersion.current;
    try {
      const data = await api<Workspace>();
      if (readVersion.current === seq) { setWorkspace(data); setError(""); }
    } catch (err) {
      if (readVersion.current === seq) setError(err instanceof Error ? err.message : "불러오지 못했습니다.");
    } finally { if (readVersion.current === seq) setLoading(false); }
  }, [signedIn]);

  useEffect(() => {
    const update = () => setClock(Date.now());
    update();
    const timer = window.setInterval(update, 30_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    void load();
    if (!signedIn) return;
    const refresh = () => { if (!document.hidden) void load(); };
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => { document.removeEventListener("visibilitychange", refresh); window.clearInterval(timer); };
  }, [load, signedIn]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const importFile = useCallback(async (file: File, selectedMuseSlot?: MuseSlot) => {
    if (file.size > 4_194_304) throw new Error("JSON 파일의 크기는 4MB까지 지원합니다.");
    let snapshot;
    try { snapshot = JSON.parse(await file.text()); }
    catch { throw new Error("JSON 파일을 읽을 수 없습니다."); }
    const sources = await projectSnapshot(snapshot, selectedMuseSlot);
    await api({ action: "import", sources });
    await load();
    return sources.length;
  }, [load]);

  const poll = useCallback(async () => {
    if (!handle.current || reading.current || document.hidden) return;
    reading.current = true;
    try {
      const { file: connectedFile, slot } = handle.current;
      const file = await connectedFile.getFile();
      const signature = `${file.lastModified}:${file.size}`;
      if (signature === lastFile.current) return;
      await importFile(file, slot);
      lastFile.current = signature;
      setSyncError("");
    } catch (err) {
      const message = err instanceof Error ? err.message : "파일을 읽지 못했습니다.";
      setSyncError(`자동 갱신 파일을 확인해주세요. ${message}`);
      if (err instanceof DOMException && ["NotAllowedError", "NotFoundError", "SecurityError"].includes(err.name)) {
        handle.current = null;
        setWatching(false);
      }
    } finally { reading.current = false; }
  }, [importFile]);

  useEffect(() => {
    if (!watching) return;
    const timer = window.setInterval(() => void poll(), 25_000);
    const show = () => { if (!document.hidden) void poll(); };
    document.addEventListener("visibilitychange", show);
    return () => { document.removeEventListener("visibilitychange", show); window.clearInterval(timer); };
  }, [poll, watching]);

  async function selectWatch(slot?: MuseSlot) {
    if (!(window as FilePicker).showOpenFilePicker) {
      throw new Error("파일 자동 갱신은 PC용 Chrome 또는 Edge에서 사용할 수 있습니다. 이 브라우저에서는 JSON 가져오기를 이용해주세요.");
    }
    try {
      const [selected] = await (window as FilePicker).showOpenFilePicker!({
        multiple: false, types: [{ description: "CodexBar JSON", accept: { "application/json": [".json"] } }],
      });
      if (!selected) return false;
      const file = await selected.getFile();
      await importFile(file, slot);
      handle.current = { file: selected, slot };
      lastFile.current = `${file.lastModified}:${file.size}`;
      setWatching(true);
      setSyncError("");
      setNotice("파일이 바뀌면 이 화면에서 사용량을 갱신합니다.");
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return false;
      throw err;
    }
  }

  async function finish(task: Task) {
    if (busyTask) return;
    setBusyTask(task.id);
    try { await api({ action: "task-update", ...task, state: "done" }); await load(); setNotice("업무를 완료했습니다."); }
    catch (err) { setError(err instanceof Error ? err.message : "업무를 변경하지 못했습니다."); }
    finally { setBusyTask(null); }
  }

  const active = workspace.tasks.filter(task => task.state !== "done");
  const freshDevices = workspace.devices.filter(device => clock !== null && device.tasksSeen !== null && clock - device.tasksSeen <= staleAfterMs);
  const runtimeTasks = [...new Map(freshDevices
    .sort((a, b) => (a.tasksSeen ?? 0) - (b.tasksSeen ?? 0))
    .flatMap(device => device.tasks.map(task => [task.id, { ...task, device: device.name }] as const))).values()];
  const hadRuntimeData = workspace.devices.some(device => device.tasksSeen !== null);
  const done = workspace.tasks.filter(task => task.state === "done");
  const shownTasks = (showDone ? done : active).filter(task => !taskSlot || task.slot === taskSlot);
  const showRuntime = !showDone && (!taskSlot || taskSlot === "gpt") && hadRuntimeData;
  const recordedSlots = slotIds.filter(slot => sourceFor(slot, workspace) ||
    workspace.accounts.some(account => account.slot === slot && account.used !== null));
  const museCount = recordedSlots.filter(slot => slot.startsWith("muse")).length;
  const recorded = recordedSlots.length;

  function card(slot: Slot) {
    return <AccountCard key={slot} slot={slot} workspace={workspace} now={clock} signedIn={signedIn}
      onEdit={() => setPanel({ type: "account", slot })}
      onNewTask={() => setPanel({ type: "task", slot })} />;
  }

  return <div className="shell">
    <header className="bar"><div className="bar-inner">
      <div className="brand"><span><Activity size={23} aria-hidden="true" /></span><strong>AI 사용 현황</strong></div>
      <div className="header-actions">
        {signedIn ? <button className="button light" onClick={() => setPanel({ type: "sync" })}>
          <FolderSync size={18} aria-hidden="true" /><span>{watching ? "파일 연결됨" : "사용량 연결"}</span></button> :
          <a className="button primary" href={signIn} target="_top">로그인</a>}
      </div>
    </div></header>
    <main>
      {!signedIn && <div className="message"><a href={signIn} target="_top">ChatGPT 계정으로 로그인</a>하면 계정별 사용량과 업무를 저장할 수 있습니다.</div>}
      {error && <div className="message alert" role="alert"><span>{error}</span><button onClick={() => void load()}>다시 불러오기</button></div>}
      {syncError && <div className="message alert" role="alert"><span>{syncError}</span>
        <button onClick={() => setPanel({ type: "sync" })}>연결 확인</button></div>}
      <section className="overview" aria-label="업무와 사용량 요약">
        <div className="intro"><p className="date">{clock === null ? " " : kstDate.format(clock)}</p>
          <h1>내 AI 대시보드</h1><p>AI별 남은 사용량과 진행 중인 업무를 한 화면에서 확인하세요.</p></div>
        <div className="overview-counts">
          <div><span>사용량 등록</span><strong>{loading ? "–" : recorded}<small> / 6</small></strong></div>
          <div><span>진행 중</span><strong>{loading ? "–" : active.filter(task => task.state === "doing").length + runtimeTasks.filter(task => task.state === "doing").length}<small>건</small></strong></div>
        </div>
      </section>

      <div className="columns">
        <section className="usage" aria-labelledby="usage-heading">
          <div className="section-head"><h2 id="usage-heading"><Gauge size={19} aria-hidden="true" /> 사용량</h2></div>
          <div className="account-grid">{card("gpt")}{card("pickle")}</div>
          <div className="section-head muse-head">
            <div><h2><Sparkles size={20} aria-hidden="true" /> 뮤즈 AI</h2>
              <p>계정별 주간 사용량</p></div>
            <span className="small-count">{museCount} / 4 등록</span>
          </div>
          <div className="account-grid muse-grid">{museSlots.map(card)}</div>
        </section>

        <section className="tasks-section" aria-labelledby="tasks-heading">
          <div className="section-head"><h2 id="tasks-heading"><ListChecks size={20} aria-hidden="true" /> 업무 현황</h2>
            {signedIn && <button className="button primary" onClick={() => setPanel({ type: "task", slot: taskSlot || undefined })}><Plus size={16} aria-hidden="true" /> 업무 추가</button>}
          </div>
          <div className="task-box">
            <div className="task-box-head"><strong>{showDone ? "완료한 업무" : "진행 중 · 대기"}</strong>
              <button className="text-button" aria-pressed={showDone} onClick={() => setShowDone(!showDone)}>
                {showDone ? "진행 중 보기" : `완료 보기 (${done.length})`}</button>
            </div>
            <label className="task-filter">AI 계정
              <select value={taskSlot} onChange={event => setTaskSlot(event.target.value as Slot | "")}>
                <option value="">전체</option>{slotIds.map(slot =>
                  <option key={slot} value={slot}>{accountOption(slot, workspace.accounts)}</option>)}
              </select>
            </label>
            {showRuntime && <div className="runtime-box">
              <div className="runtime-heading"><strong>PC에서 감지한 Codex 업무</strong>
                {!!runtimeTasks.length && <span className="source-tag live">자동 동기화</span>}</div>
              {runtimeTasks.length ? <ul className="task-list">
                {runtimeTasks.map(task => <li key={task.id}><div className="task-detail">
                  <strong>{task.title}</strong><span><span className={`task-state ${task.state}`}>{task.state === "approval" ? "승인 대기" : "진행 중"}</span>{task.device}</span>
                </div></li>)}</ul> :
                <p className="form-hint">{freshDevices.length ? "연결된 Codex에 진행 중인 업무가 없습니다." : "최근 Codex 업무 갱신이 없습니다."}</p>}
            </div>}
            {shownTasks.length ? <ul className="task-list">
              {shownTasks.map(task => <li key={task.id}>
                <button className="task-detail" onClick={() => setPanel({ type: "task", task })}>
                  <strong>{task.title}</strong><span><TaskStateMark state={task.state} />{recordName(task.slot, workspace.accounts)}</span>
                </button>
                {task.state !== "done" ? <button className="icon-button" aria-label={`${task.title} 완료`} title="완료로 표시"
                  disabled={busyTask !== null} onClick={() => void finish(task)}><Check size={17} aria-hidden="true" /></button> :
                  <button className="icon-button" aria-label={`${task.title} 편집`} onClick={() => setPanel({ type: "task", task })}><Ellipsis size={17} aria-hidden="true" /></button>}
              </li>)}
            </ul> : <div className="empty"><span><CircleDot size={24} aria-hidden="true" /></span>
              <strong>{loading ? "업무 불러오는 중" : showDone ? "완료한 업무가 없습니다" : showRuntime && runtimeTasks.length ? "직접 등록한 업무가 없습니다" : "진행 중인 업무가 없습니다"}</strong>
              {!showDone && !loading && signedIn && <button className="text-button" onClick={() => setPanel({ type: "task", slot: taskSlot || undefined })}>업무 추가하기</button>}
            </div>}
          </div>
        </section>
      </div>
      <footer>
        <a href={repo} target="_blank" rel="noreferrer">GitHub · 한국어 버전</a>
        <a href="/codexbar-license.txt" target="_blank" rel="noreferrer">CodexBar · MIT</a>
      </footer>
    </main>

    {panel?.type === "account" && <AccountDialog key={panel.slot} slot={panel.slot} workspace={workspace} close={() => setPanel(null)}
      save={async payload => { await api(payload); await load(); setPanel(null); setNotice("계정 정보를 저장했습니다."); }} />}
    {panel?.type === "task" && <TaskDialog task={panel.task} initialSlot={panel.slot} accounts={workspace.accounts} close={() => setPanel(null)}
      save={async payload => { await api(payload); await load(); setPanel(null); setNotice("업무를 저장했습니다."); }} />}
    {panel?.type === "sync" && <SyncDialog watching={watching} workspace={workspace} now={clock} close={() => setPanel(null)} selectWatch={selectWatch}
      refresh={load} revoke={async (id) => { await api({ action: "device-remove", id }); await load(); setNotice("PC 연결을 해제했습니다."); }}
      stop={() => { handle.current = null; setWatching(false); setSyncError(""); setNotice("파일 연결을 해제했습니다."); }}
      importFile={async (file, slot) => { const count = await importFile(file, slot); setNotice(`사용량 ${count}건을 가져왔습니다.`); }} />}
    <div aria-live="polite" role="status">{notice && <span className="toast"><Check size={17} aria-hidden="true" />{notice}</span>}</div>
  </div>;
}

function TaskStateMark({ state }: { state: TaskState }) {
  return <span className={`task-state ${state}`}>{taskStates[state]}</span>;
}

function AccountCard({ slot, workspace, now, signedIn, onEdit, onNewTask }: {
  slot: Slot; workspace: Workspace; now: number | null; signedIn: boolean; onEdit: () => void; onNewTask: () => void;
}) {
  const entry = workspace.accounts.find(account => account.slot === slot);
  const observed = sourceFor(slot, workspace);
  const selected = observed && (!entry?.observed || observed.seen >= entry.observed) ? observed : undefined;
  const manual = entry?.used !== null && entry?.used !== undefined && entry.observed;
  const manualReset = entry?.reset ?? (slot === "pickle" && entry?.observed ? nextPickleReset(entry.observed) : null);
  const used = selected ? selected.windows : manual ?
    [{ kind: "weekly" as const, used: entry!.used!, reset: manualReset }] : [];
  const seen = selected?.seen ?? entry?.observed;
  const expired = !!(now && used.some(quota => quota.reset !== null && quota.reset <= now));
  const stale = expired || !!(now && selected && now - selected.seen > staleAfterMs);
  const type = slot === "gpt" ? "gpt" : slot === "pickle" ? "pickle" : "muse";
  const Icon = type === "gpt" ? Bot : type === "pickle" ? FlaskConical : Sparkles;

  return <article className={`account ${type}`}>
    <div className="account-head"><span className="service-icon"><Icon size={20} aria-hidden="true" /></span>
      <div><h3>{type === "muse" ? recordName(slot, workspace.accounts) : slots[slot].name}</h3>
        <p>{type === "muse" && entry?.label ? slots[slot].label : type !== "muse" ? slots[slot].label : "주간 한도"}</p></div>
      {signedIn && <button className="icon-button" title="사용량 및 계정 설정"
        aria-label={`${slots[slot].name} ${slots[slot].label} 설정`} onClick={onEdit}><Ellipsis size={19} aria-hidden="true" /></button>}
    </div>
    {used.length ? <div className="meters">{used.map((window, index) => <Meter key={`${window.kind}-${index}`} window={window} now={now} />)}</div> :
      <div className="no-reading"><div><strong>–</strong><span>사용량 미등록</span></div><div className="track" /></div>}
    <div className="card-foot">
      <span className={`source-tag ${stale ? "stale" : selected ? "live" : ""}`}>
        {stale ? expired ? "갱신 필요" : "이전 스냅샷" : selected ? "CodexBar" : manual ? "직접 입력" : "미연결"}
      </span>
      {seen ? <time dateTime={new Date(seen).toISOString()}>{kstTime.format(seen)}</time> : null}
      <a href={slots[slot].url} target="_blank" rel="noreferrer">{slot === "gpt" ? "사용량 열기" : "앱 열기"}</a>
      {signedIn && <button className="card-task" type="button" aria-label={`${recordName(slot, workspace.accounts)} 업무 추가`} onClick={onNewTask}>+ 업무</button>}
    </div>
  </article>;
}

function Meter({ window, now }: { window: QuotaWindow; now: number | null }) {
  const value = remaining(window.used);
  const label = window.kind === "session" ? "세션 한도" : window.kind === "weekly" ? "주간 한도" : "기타 한도";
  const expired = !!(now && window.reset !== null && window.reset <= now);
  return <div className="meter">
    <div className="meter-head"><span>{label}</span><strong>{digits.format(value)}<span>% 남음</span></strong></div>
    <div className={`track ${quotaLevel(window.used)}`} role="progressbar" aria-label={`${label} 잔여율`} aria-valuemin={0}
      aria-valuemax={100} aria-valuenow={value}><span style={{ width: `${value}%` }} /></div>
    {window.reset && <div className="reset"><Clock3 size={13} aria-hidden="true" />{expired ? "마지막 리셋 예정 " : "리셋 예정 "}{kstTime.format(window.reset)}</div>}
  </div>;
}

function Dialog({ title, close, children, busy = false }: {
  title: string; close: () => void; children: ReactNode; busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return <dialog className="dialog" ref={ref} aria-labelledby="dialog-title" onCancel={event => {
    event.preventDefault(); if (!busy) close();
  }}><div className="dialog-inner">
    <div className="dialog-head"><h2 id="dialog-title">{title}</h2>
      <button className="icon-button" type="button" aria-label="닫기" disabled={busy} onClick={close}><X size={22} aria-hidden="true" /></button></div>
    {children}
  </div></dialog>;
}

function localDateInput(timestamp?: number | null) {
  return timestamp ? new Date(timestamp + 9 * 3600_000).toISOString().slice(0, 16) : "";
}

function sourceName(source: Source) {
  const weekly = source.windows.find(window => window.kind === "weekly");
  const fixed = museSlots.find(slot => museKeysBySlot[slot] === source.key);
  const idLabel = fixed ? `${slots[fixed].label} 스냅샷` : `계정 ID 끝자리 ${source.key.slice(-6)}`;
  return `${idLabel}${weekly ? ` · ${digits.format(remaining(weekly.used))}% 남음` : ""}`;
}

function AccountDialog({ slot, workspace, close, save }: {
  slot: Slot; workspace: Workspace; close: () => void; save: (payload: object) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const account = workspace.accounts.find(entry => entry.slot === slot);
  const isMuse = isMuseSlot(slot);
  const museSources = workspace.sources.filter(source => source.key.startsWith("muse-") &&
    (!museSlots.some(museSlot => museKeysBySlot[museSlot] === source.key) || (isMuse && museKeysBySlot[slot] === source.key)) &&
    !workspace.accounts.some(entry => entry.slot !== slot && entry.syncKey === source.key));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const used = String(fields.get("used") ?? "");
    const reset = String(fields.get("reset") ?? "");
    setBusy(true);
    setError("");
    try {
      await save({ action: "account", slot, label: String(fields.get("label") ?? ""), syncKey: fields.get("source") || null,
        used: used === "" ? null : Number(used), reset: reset === "" ? null : Date.parse(`${reset}+09:00`) });
    } catch (err) { setError(err instanceof Error ? err.message : "저장에 실패했습니다."); }
    finally { setBusy(false); }
  }

  return <Dialog title={`${slots[slot].name}${isMuse ? ` ${slots[slot].label}` : ""} 설정`} close={close} busy={busy}>
    <form onSubmit={submit} className="form">
      {isMuse && <label>계정 별칭<input name="label" maxLength={32} placeholder={slots[slot].label} defaultValue={account?.label} /></label>}
      {isMuse && <label>CodexBar 계정 연결<select name="source" defaultValue={account?.syncKey ?? ""}>
        <option value="">계정 번호로 자동 연결</option>
        {museSources.map(source => <option key={source.key} value={source.key}>{sourceName(source)}</option>)}
      </select>{!museSources.length && <span className="form-hint">사용량 연결에서 뮤즈 AI 스냅샷을 가져오면 선택할 수 있습니다.</span>}</label>}
      {slot === "gpt" && <p className="form-hint">CodexBar에서 가져온 Work·Codex 한도가 이 카드에 표시됩니다. 아래에는 주간 사용률을 직접 기록할 수 있습니다.</p>}
      {slot === "pickle" && <p className="form-hint">피클 앱의 ‘내 피클’에서 이번 주 사용률을 확인한 뒤 입력하세요.</p>}
      <label>주간 사용률 (%)<input type="number" name="used" min={0} max={100} step="0.1" placeholder="예: 25" defaultValue={account?.used ?? ""} /></label>
      {slot === "pickle" ? <p className="form-hint">다음 리셋 예정 {kstTime.format(nextPickleReset(Date.now()))} (한국 시간)</p> :
        <label>리셋 예정 (한국 시간)<input type="datetime-local" name="reset" defaultValue={localDateInput(account?.reset)} /></label>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-actions"><button className="button light" type="button" onClick={close} disabled={busy}>닫기</button>
        <button className="button primary" disabled={busy}>{busy ? "저장 중" : "저장"}</button></div>
    </form>
  </Dialog>;
}

function accountOption(slot: Slot, accounts: Account[]) {
  return isMuseSlot(slot) ? `뮤즈 AI · ${recordName(slot, accounts)}` : slots[slot].name;
}

function TaskDialog({ task, initialSlot, accounts, close, save }: { task?: Task; initialSlot?: Slot; accounts: Account[]; close: () => void; save: (payload: object) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const recordId = useRef("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (!task && !recordId.current) recordId.current = crypto.randomUUID();
    setBusy(true);
    try { await save({ action: task ? "task-update" : "task-create", id: task?.id ?? recordId.current, revision: task?.revision, ...fields }); }
    catch (err) { setError(err instanceof Error ? err.message : "저장에 실패했습니다."); }
    finally { setBusy(false); }
  }
  return <Dialog title={task ? "업무 수정" : "업무 추가"} close={close} busy={busy}>
    <form onSubmit={submit} className="form">
      <label>업무 이름<input name="title" required maxLength={100} defaultValue={task?.title} placeholder="예: 영상 1차 시안 생성" /></label>
      <div className="form-grid"><label>AI 계정<select name="slot" defaultValue={task?.slot ?? initialSlot ?? "gpt"}>{slotIds.map(slot =>
        <option key={slot} value={slot}>{accountOption(slot, accounts)}</option>)}</select></label>
        <label>상태<select name="state" defaultValue={task?.state ?? "doing"}>{Object.entries(taskStates).map(([value, name]) =>
          <option key={value} value={value}>{name}</option>)}</select></label></div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-actions"><button className="button light" type="button" onClick={close} disabled={busy}>닫기</button>
        <button className="button primary" disabled={busy}>{busy ? "저장 중" : "저장"}</button></div>
    </form>
  </Dialog>;
}

function SyncDialog({ watching, workspace, now, close, selectWatch, stop, importFile, refresh, revoke }: {
  watching: boolean; workspace: Workspace; now: number | null; close: () => void; selectWatch: (slot?: MuseSlot) => Promise<boolean>; stop: () => void;
  importFile: (file: File, slot?: MuseSlot) => Promise<void>; refresh: () => Promise<void>; revoke: (id: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const [museSlot, setMuseSlot] = useState<MuseSlot | "">("");
  async function run(action: () => Promise<boolean | void>) {
    setBusy(true);
    setError("");
    try { if (await action() !== false) close(); }
    catch (err) { setError(err instanceof Error ? err.message : "파일을 읽지 못했습니다."); }
    finally { setBusy(false); }
  }
  return <Dialog title="사용량 연결" close={close} busy={busy}>
    <div className="sync-options">
      <div className="sync-item"><span><FolderSync size={20} aria-hidden="true" /></span><div><strong>PC 백그라운드 동기화</strong>
        <p>PC 수집기를 실행하면 브라우저를 닫아도 사용량을 갱신합니다.</p>
        {workspace.deviceReady ? <form className="pair-form" action="/api/monitor/device" method="post" onSubmit={() => {
          window.setTimeout(() => void refresh(), 1500);
        }}>
          <label>PC 이름<input name="name" maxLength={32} placeholder="내 PC" /></label>
          <button className="button primary" disabled={busy || workspace.devices.length >= 8}>PC 연결 파일 받기</button>
        </form> : <p className="form-hint">PC 연결 파일 발급을 사용할 수 없습니다.</p>}
        {workspace.devices.length >= 8 && <p className="form-hint">최대 8개까지 연결할 수 있습니다.</p>}
        <a href="/sync-guide.html" className="button light" target="_blank" rel="noreferrer">설정 방법</a>
        {workspace.devices.length > 0 && <ul className="device-list">
          {workspace.devices.map(device => <li key={device.id}>
            <span><strong>{device.name}</strong><small>{device.lastSeen
              ? `${kstTime.format(device.lastSeen)} 수신${now && now - device.lastSeen > staleAfterMs ? " · 갱신 필요" : ""}`
              : "첫 수신 대기"}</small></span>
            <button type="button" className="text-button" disabled={busy} onClick={async () => {
              setBusy(true);
              setError("");
              try { await revoke(device.id); }
              catch (err) { setError(err instanceof Error ? err.message : "연결을 해제하지 못했습니다."); }
              finally { setBusy(false); }
            }}>연결 해제</button>
          </li>)}
        </ul>}
      </div></div>
      <div className="sync-item"><span><FileIcon /></span><div><strong>JSON 파일 가져오기</strong>
        <p>CodexBar Dashboard v1 파일을 선택합니다. 번호를 지정하면 단일 뮤즈 계정 파일과 갱신 파일에 적용됩니다.</p>
        <label className="import-label">단일 뮤즈 파일의 계정<select value={museSlot}
          onChange={event => setMuseSlot(event.target.value as MuseSlot | "")}>
          <option value="">자동 인식</option>{museSlots.map(slot =>
            <option key={slot} value={slot}>{slots[slot].label}</option>)}
        </select></label>
        <input hidden ref={input} type="file" accept=".json,application/json" onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void run(() => importFile(file, museSlot || undefined));
        }} />
        <button className="button light" disabled={busy} onClick={() => input.current?.click()}>파일 선택</button></div></div>
      <div className="sync-item"><span><FolderSync size={20} aria-hidden="true" /></span><div><strong>PC에서 파일 자동 갱신</strong>
        <p>PC의 Chrome·Edge에서 갱신 중인 JSON 파일을 선택하세요. 화면을 열어둔 동안 바뀐 사용량을 읽습니다.</p>
        <div className="sync-actions">{watching ? <button className="button light" disabled={busy}
          onClick={() => { stop(); close(); }}>파일 연결 해제</button> :
          <button className="button primary" disabled={busy} onClick={() => void run(() => selectWatch(museSlot || undefined))}>갱신 파일 연결</button>}
        </div></div></div>
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
  </Dialog>;
}

function FileIcon() { return <Link2 size={20} aria-hidden="true" />; }
