// What agent-nap decides and does, given its tools as `io` (main.js hands in Herdr's,
// the tests fakes): which Claude Code agents may sleep, how one goes to sleep and
// wakes, and the labels on its terminal that remember it.
//
// Asleep means: Claude Code exited with /exit, its shell stays in the pane, and
// `claude --resume <session>` is typed at the prompt (no Enter). The terminal keeps
// the session in labels, so every Herdr window can list it and wake it.

export const DAY = 86400000;
export const DAYS = [3, 7, 14, 30];
export const DEFAULT_DAYS = 7;
// Shared state (one value for every copy and window).
export const SETTINGS = "agent-nap.days"; // whole days; 0 = never on its own
export const ASK = "agent-nap.ask"; // a menu's request for its bar: { n, to, op, address? }
export const LEASE = "agent-nap.lease"; // the bar that runs the checks: { id, until }
export const L = { session: "nap.session", at: "nap.at", title: "nap.title", mb: "nap.mb" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function readDays(v) {
  return Number.isInteger(v) && v >= 0 ? v : DEFAULT_DAYS;
}

// ~/.claude/sessions/<pid>.json: Claude Code writes it while it runs and removes it on exit.
export function readSession(text) {
  try {
    const d = JSON.parse(text);
    return UUID.test(d?.sessionId) ? d.sessionId : null;
  } catch {
    return null;
  }
}

// Agents worth a closer look: Claude Code on this computer, finished (idle or done),
// not pinned, not in the tab on screen, with no sub-agent still running.
export function candidates(agents, terminals, shownTab = null) {
  const parents = new Set(terminals.filter((t) => t.state === "live" && t.parent).map((t) => t.parent));
  return agents
    .filter((a) => a.app === "claude-code" && (a.status === "idle" || a.status === "done"))
    .filter((a) => !a.pinned && !a.focused && a.tab !== shownTab && !a.address.includes("/") && !parents.has(a.address))
    .map((a) => a.address);
}

// The core's look at one terminal (`hc get --json`): it may sleep if Claude Code is
// still finished, has been for `days`, and runs inside a shell (so the pane stays).
export function sleepy(t, now, days) {
  const s = t?.status;
  if (t?.state !== "live" || s?.app !== "claude-code" || (s.state !== "idle" && s.state !== "done")) return false;
  if (!(typeof t.status_ms === "number" && now - t.status_ms >= days * DAY)) return false;
  const fg = t.foreground?.pid;
  return Number.isInteger(fg) && fg !== t.pid;
}

// `ps -axo pid=,ppid=,rss=,command=` as a process tree.
export function readPs(ps) {
  const procs = new Map();
  for (const line of ps.split("\n")) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s?(.*)$/);
    if (m) procs.set(Number(m[1]), { ppid: Number(m[2]), kb: Number(m[3]), command: m[4] });
  }
  return procs;
}

// A process and everything under it.
export function tree(procs, root) {
  const out = [];
  for (const [pid, p] of procs) {
    for (let q = pid, n = 0; q > 0 && n < 64; q = procs.get(q)?.ppid, n++) {
      if (q === root) {
        out.push(p);
        break;
      }
    }
  }
  return out;
}

// Claude Code's Bash tool runs commands through its shell snapshots; one still running
// while Claude is finished is a background command (a dev server, a watcher), which
// /exit would end.
export function backgroundCommand(procs, root) {
  return tree(procs, root).some((p) => p.command.includes("/.claude/shell-snapshots/"));
}

export function resumeLine(session) {
  if (!UUID.test(session)) throw new Error(`not a session id: ${session}`);
  return `claude --resume ${session}`;
}

// `hc keys` names: a space is "space", every other character of the line is its own key.
export function keysFor(line) {
  return [...line].map((c) => (c === " " ? "space" : c));
}

// Claude's title for the terminal, without the status glyph it puts in front.
export function cleanTitle(title) {
  const t = String(title ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();
  return t.length > 80 ? `${t.slice(0, 79)}…` : t;
}

export function sleepers(terminals) {
  return terminals
    .filter((t) => t.state === "live" && UUID.test(t.labels?.[L.session] ?? ""))
    .map((t) => ({
      address: t.address,
      session: t.labels[L.session],
      at: Number(t.labels[L.at]) || 0,
      title: t.labels[L.title] || "Claude Code",
      mb: Number(t.labels[L.mb]) || 0,
      space: t.labels["herdr.space"] ?? null,
    }))
    .sort((a, b) => b.at - a.at);
}

async function look(address, io) {
  try {
    const r = await io.hc(["get", address, "--json"]);
    return r.code === 0 ? JSON.parse(r.stdout) : null;
  } catch {
    return null;
  }
}

async function forget(address, io) {
  await io.hc(["label", address, ...Object.values(L).map((k) => `${k}=`)]).catch(() => null);
}

// Puts one agent to sleep. Returns { ok: true, mb } or { ok: false, why }.
export async function nap(address, io, days) {
  const t = await look(address, io);
  if (!sleepy(t, io.now(), days)) return { ok: false, why: "not finished long enough" };
  const pid = t.foreground.pid;
  const session = readSession(await io.read(`${io.home}/.claude/sessions/${pid}.json`));
  if (!session) return { ok: false, why: "no Claude Code session" };
  // A Claude Code that was never asked anything has no transcript: --resume can't bring it back.
  if (!(await io.saved(session))) return { ok: false, why: "nothing saved to resume" };
  const procs = readPs(await io.ps());
  if (backgroundCommand(procs, pid)) return { ok: false, why: "a background command is running" };
  const mb = Math.round(tree(procs, pid).reduce((s, p) => s + p.kb, 0) / 1024);
  const labelled = await io.hc(["label", address, `${L.session}=${session}`, `${L.at}=${io.now()}`, `${L.title}=${cleanTitle(t.title)}`, `${L.mb}=${mb}`]).catch(() => null);
  if (labelled?.code !== 0) return { ok: false, why: "couldn't label it" };
  // A last look: it may have started working meanwhile.
  const again = await look(address, io);
  if (!sleepy(again, io.now(), days) || again.foreground.pid !== pid) {
    await forget(address, io);
    return { ok: false, why: "it started working" };
  }
  // hc waits for a person's unfinished draft rather than type over it.
  await io.hc(["send", address, "/exit", "--json"]).catch(() => null);
  let gone = false;
  for (let i = 0; i < 40 && !gone; i++) {
    await io.sleep(250);
    const now = await look(address, io);
    gone = Boolean(now) && now.foreground?.pid !== pid;
  }
  if (!gone) {
    await forget(address, io);
    return { ok: false, why: "Claude Code didn't exit" };
  }
  await io.sleep(300);
  await io.hc(["keys", address, ...keysFor(resumeLine(session))]).catch(() => null);
  return { ok: true, mb };
}

// Wakes a sleeper: runs the resume line, if the shell is still what's in front there.
export async function wake(sleeper, io) {
  const t = await look(sleeper.address, io);
  if (!t || t.state !== "live" || t.foreground?.pid !== t.pid) return false;
  await io.hc(["keys", sleeper.address, "ctrl+u"]);
  await io.hc(["send", sleeper.address, resumeLine(sleeper.session), "--json"]);
  return true;
}

// One round: forget sleepers that are agents again (woken), then put to sleep the
// agents finished for `days` (0: any finished one; null: none).
export async function round(io, { agents, terminals, shownTab = null, days }) {
  const live = new Set(agents.map((a) => a.address));
  for (const s of sleepers(terminals)) if (live.has(s.address)) await forget(s.address, io);
  if (days == null) return [];
  const slept = [];
  for (const address of candidates(agents, terminals, shownTab)) {
    const r = await nap(address, io, days);
    if (r.ok) slept.push({ address, mb: r.mb });
  }
  return slept;
}

export function ago(ms, now) {
  const m = Math.max(0, Math.floor((now - ms) / 60000));
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
}

export function size(mb) {
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`;
}
