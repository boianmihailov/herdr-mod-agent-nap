import { test, expect } from "bun:test";
import { DAY, L, readDays, readSession, candidates, sleepy, readPs, tree, backgroundCommand, resumeLine, keysFor, cleanTitle, sleepers, nap, wake, round, ago, size } from "../mods/agent-nap/nap.js";

const NOW = 1_800_000_000_000;
const SID = "0b1c2d3e-4f50-4617-8293-a4b5c6d7e8f9";

// A core with terminals running a shell (pid 100, 200, ...) and maybe Claude Code in it.
type Term = { address: string; state: string; pid: number; title: string; labels: Record<string, string>; status: any; status_ms: number; foreground: { pid: number } };
const PS = "  101   100  300000 claude\n  150   101  100000 npm exec @acme/some-mcp\n  151   150   50000 node /home/me/.npm/_npx/x/index.js\n  999     1  700000 /Applications/Other.app/Contents/MacOS/Other --flag\n";
function core(opts: { exits?: boolean; works?: boolean; saved?: boolean; background?: boolean } = {}) {
  const terms = new Map<string, Term>();
  const sessions = new Map<string, string>();
  const calls: string[][] = [];
  const typed: Record<string, string[]> = {};
  const add = (address: string, pid: number, idleDays: number, state = "done") => {
    terms.set(address, { address, state: "live", pid, title: "✳ Fix the login form", labels: { "herdr.space": "s1" }, status: { app: "claude-code", state }, status_ms: NOW - idleDays * DAY, foreground: { pid: pid + 1 } });
    sessions.set(`/home/me/.claude/sessions/${pid + 1}.json`, JSON.stringify({ pid: pid + 1, sessionId: SID, cwd: "/home/me/acme" }));
  };
  let looks = 0;
  const io = {
    home: "/home/me",
    now: () => NOW,
    sleep: async () => {},
    read: async (path: string) => sessions.get(path) ?? null,
    saved: async (session: string) => opts.saved !== false && session === SID,
    ps: async () => PS + (opts.background ? "  160   101   1000 /bin/zsh -c source /home/me/.claude/shell-snapshots/snapshot-zsh-1.sh && eval 'npm run dev'\n" : ""),
    hc: async (args: string[]) => {
      calls.push(args);
      const [cmd, address, ...rest] = args;
      const t = terms.get(address);
      if (!t) return { code: 1, stdout: "", stderr: "no such terminal" };
      if (cmd === "get") {
        looks++;
        if (opts.works && looks === 2) t.status = { app: "claude-code", state: "working" };
        return { code: 0, stdout: JSON.stringify(t), stderr: "" };
      }
      if (cmd === "label") {
        for (const kv of rest) {
          const [k, ...v] = kv.split("=");
          if (v.join("=") === "") delete t.labels[k];
          else t.labels[k] = v.join("=");
        }
        return { code: 0, stdout: "{}", stderr: "" };
      }
      if (cmd === "send" && rest[0] === "/exit" && opts.exits !== false && t.foreground.pid !== t.pid) {
        t.foreground = { pid: t.pid };
        t.status = null;
      }
      if (cmd === "keys") (typed[address] ??= []).push(...rest);
      return { code: 0, stdout: "{}", stderr: "" };
    },
  };
  return { terms, sessions, calls, typed, add, io };
}

test("settings and session files read safely", () => {
  expect([readDays(undefined), readDays(0), readDays(14), readDays(-1), readDays("7"), readDays(2.5)]).toEqual([7, 0, 14, 7, 7, 7]);
  expect(readSession(JSON.stringify({ sessionId: SID }))).toBe(SID);
  for (const bad of [null, "", "{", "[]", JSON.stringify({ sessionId: "abc" }), JSON.stringify({ sessionId: `${SID}; rm -rf ~` })]) expect(readSession(bad)).toBe(null);
});

test("only finished Claude Code agents here, not pinned, not on screen, without running sub-agents, are candidates", () => {
  const a = (address: string, more: object = {}) => ({ address, app: "claude-code", status: "done", pinned: false, focused: false, tab: "t-x", ...more });
  const agents = [
    a("t1"),
    a("t2", { status: "idle" }),
    a("t3", { status: "working" }),
    a("t4", { status: "blocked" }),
    a("t5", { app: "codex" }),
    a("t6", { pinned: true }),
    a("t7", { focused: true }),
    a("t8", { tab: "shown" }),
    a("box/t9"),
    a("t10"),
    a("t11"),
  ];
  const terminals = [{ address: "t12", state: "live", parent: "t10" }, { address: "t13", state: "finished", parent: "t11" }];
  expect(candidates(agents, terminals, "shown")).toEqual(["t1", "t2", "t11"]);
});

test("a terminal may sleep once finished for the days asked, with Claude Code inside a shell", () => {
  const t = { state: "live", pid: 100, status: { app: "claude-code", state: "done" }, status_ms: NOW - 7 * DAY, foreground: { pid: 101 } };
  expect(sleepy(t, NOW, 7)).toBe(true);
  expect(sleepy(t, NOW, 8)).toBe(false);
  expect(sleepy({ ...t, status: { app: "claude-code", state: "idle" } }, NOW, 0)).toBe(true);
  expect(sleepy({ ...t, status: { app: "claude-code", state: "working" } }, NOW, 0)).toBe(false);
  expect(sleepy({ ...t, status: null }, NOW, 0)).toBe(false);
  // Claude Code as the terminal's own program: exiting would close the pane.
  expect(sleepy({ ...t, foreground: { pid: 100 } }, NOW, 0)).toBe(false);
  expect(sleepy({ ...t, state: "finished" }, NOW, 0)).toBe(false);
  expect(sleepy(null, NOW, 0)).toBe(false);
});

test("the process tree: memory under Claude Code, and a background command it still runs", () => {
  const procs = readPs(PS);
  expect(tree(procs, 101).reduce((s, p) => s + p.kb, 0)).toBe(450000);
  expect(procs.get(999)!.command).toBe("/Applications/Other.app/Contents/MacOS/Other --flag");
  expect(tree(readPs(""), 101)).toEqual([]);
  expect(backgroundCommand(procs, 101)).toBe(false);
  expect(backgroundCommand(readPs(PS + "  160   150   1000 /bin/zsh -c source /home/me/.claude/shell-snapshots/s.sh && eval 'npm run dev'\n"), 101)).toBe(true);
});

test("the resume line is typed key by key and only ever holds a session id", () => {
  expect(keysFor(resumeLine(SID))).toEqual([..."claude", "space", "-", "-", ..."resume", "space", ...SID]);
  expect(() => resumeLine("x; rm -rf ~")).toThrow();
  expect(cleanTitle("✳ Fix the login form")).toBe("Fix the login form");
  expect(cleanTitle("⠂ " + "a".repeat(100))).toHaveLength(80);
});

test("an agent goes to sleep: labelled, /exit, then the resume line waits at the prompt", async () => {
  const c = core();
  c.add("t1", 100, 9);
  expect(await nap("t1", c.io, 7)).toEqual({ ok: true, mb: Math.round(450000 / 1024) });
  expect(c.terms.get("t1")!.labels).toEqual({ "herdr.space": "s1", [L.session]: SID, [L.at]: String(NOW), [L.title]: "Fix the login form", [L.mb]: "439" });
  expect(c.calls.filter((x) => x[0] === "send")).toEqual([["send", "t1", "/exit", "--json"]]);
  expect(c.typed.t1).toEqual(keysFor(`claude --resume ${SID}`));
  expect(sleepers([...c.terms.values()])).toEqual([{ address: "t1", session: SID, at: NOW, title: "Fix the login form", mb: 439, space: "s1" }]);
});

test("nothing is typed when there's no session or nothing saved, it starts working, or Claude Code doesn't exit", async () => {
  const none = core();
  none.add("t1", 100, 9);
  none.sessions.clear();
  expect((await nap("t1", none.io, 7)).ok).toBe(false);
  expect(none.calls.map((x) => x[0])).toEqual(["get"]);

  const unsaved = core({ saved: false });
  unsaved.add("t1", 100, 9);
  expect(await nap("t1", unsaved.io, 7)).toEqual({ ok: false, why: "nothing saved to resume" });
  expect(unsaved.calls.map((x) => x[0])).toEqual(["get"]);

  const serving = core({ background: true });
  serving.add("t1", 100, 9);
  expect(await nap("t1", serving.io, 7)).toEqual({ ok: false, why: "a background command is running" });
  expect(serving.calls.map((x) => x[0])).toEqual(["get"]);

  const busy = core({ works: true });
  busy.add("t1", 100, 9);
  expect(await nap("t1", busy.io, 7)).toEqual({ ok: false, why: "it started working" });
  expect(busy.calls.some((x) => x[0] === "send" || x[0] === "keys")).toBe(false);
  expect(busy.terms.get("t1")!.labels).toEqual({ "herdr.space": "s1" });

  const stuck = core({ exits: false });
  stuck.add("t1", 100, 9);
  expect(await nap("t1", stuck.io, 7)).toEqual({ ok: false, why: "Claude Code didn't exit" });
  expect(stuck.typed.t1).toBeUndefined();
  expect(stuck.terms.get("t1")!.labels).toEqual({ "herdr.space": "s1" });

  const fresh = core();
  fresh.add("t1", 100, 2);
  expect((await nap("t1", fresh.io, 7)).ok).toBe(false);
});

test("waking runs the resume line, only when the shell is in front", async () => {
  const c = core();
  c.add("t1", 100, 9);
  await nap("t1", c.io, 7);
  const [s] = sleepers([...c.terms.values()]);
  expect(await wake(s, c.io)).toBe(true);
  expect(c.calls.slice(-2)).toEqual([["keys", "t1", "ctrl+u"], ["send", "t1", `claude --resume ${SID}`, "--json"]]);
  // Something else runs there now (vim, a new Claude): leave it alone.
  c.terms.get("t1")!.foreground = { pid: 555 };
  const before = c.calls.length;
  expect(await wake(s, c.io)).toBe(false);
  expect(c.calls.slice(before).map((x) => x[0])).toEqual(["get"]);
});

test("a round forgets woken sleepers and puts to sleep only what's due", async () => {
  const c = core();
  c.add("t1", 100, 9);
  c.add("t2", 200, 2);
  c.add("t3", 300, 1);
  c.terms.get("t3")!.labels = { [L.session]: SID, [L.at]: "1" };
  const agents = ["t1", "t2", "t3"].map((address) => ({ address, app: "claude-code", status: "done", pinned: false, focused: false, tab: "x" }));
  const terminals = [...c.terms.values()];
  // null: only tidy up.
  expect(await round(c.io, { agents, terminals, days: null })).toEqual([]);
  expect(c.terms.get("t3")!.labels).toEqual({});
  expect(c.calls.some((x) => x[0] === "send")).toBe(false);
  expect(await round(c.io, { agents, terminals, days: 7 })).toEqual([{ address: "t1", mb: 439 }]);
  // 0: every finished one (ps above only knows t1's processes, so these weigh nothing).
  expect(await round(c.io, { agents: agents.filter((a) => a.address !== "t1"), terminals: [...c.terms.values()], days: 0 })).toEqual([{ address: "t2", mb: 0 }, { address: "t3", mb: 0 }]);
});

test("ages and sizes read short", () => {
  expect([ago(NOW - 5 * 60000, NOW), ago(NOW - 3 * 3600000, NOW), ago(NOW - 9 * DAY, NOW), ago(NOW + 1000, NOW)]).toEqual(["5m", "3h", "9d", "0m"]);
  expect([size(439), size(4506)]).toEqual(["439 MB", "4.4 GB"]);
});
