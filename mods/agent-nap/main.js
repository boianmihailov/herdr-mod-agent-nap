// agent-nap: puts Claude Code agents to sleep after days without work, and wakes them.
// Shown in a layout block (the status bar), it runs the checks and shows how many are
// asleep. Opened again with props { role: "menu", bar } it is that bar's menu. What
// asleep means, and the rules for who may sleep, are in nap.js.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, terminals, spaces, theme, hc, exec, readTextFile, home, shared, setShared, props, run, openOverlay, closeOverlay, notify, checking, layout } from "herdr";
import { DAYS, SETTINGS, ASK, LEASE, readDays, sleepers, woken, forget, round, wake, ago, size } from "./nap.js";

const MOD = "agent-nap";
const MOON = `mods/${MOD}/moon.svg`;
const SUN = `mods/${MOD}/sun.svg`;
const EVERY = 60 * 60000; // a round an hour
const BEAT = 5 * 60000; // how often the leading bar renews its lease
const ROW = 31;
const LIST = 10;

function tools(cx) {
  return {
    hc: (args) => hc(args),
    read: (path) => readTextFile(path).catch(() => null),
    ps: () => exec("ps", ["-axo", "pid=,ppid=,rss=,command="]).then((r) => r.stdout, () => ""),
    // Its transcript, ~/.claude/projects/<folder>/<session>.jsonl, not empty. find's
    // output decides: an unreadable folder there makes it exit non-zero anyway.
    transcript: (session) => exec("find", [`${home()}/.claude/projects`, "-maxdepth", "2", "-name", `${session}.jsonl`, "-size", "+0"])
      .then((r) => r.stdout.split("\n")[0].trim() || null, () => null),
    // Its last 256 KB: enough for the newest messages.
    tail: (path) => exec("tail", ["-c", "262144", path]).then((r) => r.stdout, () => ""),
    sleep: (ms) => cx.sleep(ms),
    now: () => Date.now(),
    home: home(),
  };
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

function shownTab() {
  return spaces().find((s) => s.active)?.tabs.find((t) => t.active)?.id ?? null;
}

class Bar {
  init(_p, cx) {
    this.me = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    this.seen = shared(ASK)?.n ?? 0;
    this.busy = false;
    this.forgetting = new Set();
    if (checking()) return;
    // A minute's grace after a start, so agents can report again first.
    this.first = cx.timer.after(60000, (cx) => this.auto(cx));
    this.timer = cx.timer.every(BEAT, (cx) => this.auto(cx));
  }

  // One bar runs the rounds, however many windows show one. It renews its lease every
  // beat, so a bar gone without a word (a reload) is replaced within three beats. The
  // lease keeps when the last round ran, so rounds stay an hour apart through reloads.
  lead(now) {
    const lease = shared(LEASE);
    if (lease && lease.id !== this.me && lease.until > now) return false;
    setShared(LEASE, { id: this.me, until: now + 3 * BEAT, last: lease?.last ?? 0 });
    return true;
  }

  auto(cx) {
    const now = Date.now();
    if (!this.lead(now) || now - shared(LEASE).last < EVERY) return;
    setShared(LEASE, { ...shared(LEASE), last: now });
    this.work(cx, readDays(shared(SETTINGS)) || null);
  }

  // Gone (a reload, the block removed): another bar may lead at once.
  close() {
    const lease = shared(LEASE);
    if (lease?.id === this.me) setShared(LEASE, { ...lease, until: 0 });
  }

  // days as round() takes it: 0 any finished agent, null only tidy up.
  work(cx, days) {
    if (this.busy) return;
    this.busy = true;
    this.task = cx.spawn(async (cx) => {
      try {
        const slept = await round(tools(cx), { agents: agents(), terminals: terminals(), shownTab: shownTab(), days });
        if (slept.length) {
          const mb = slept.reduce((s, x) => s + x.mb, 0);
          const n = slept.length === 1 ? "1 agent" : `${slept.length} agents`;
          notify({ title: `${n} asleep, ${size(mb)} freed`, body: "Press Enter in its tab to wake one, or pick it from the moon in the status bar.", level: "info" });
        }
      } finally {
        this.busy = false;
      }
    });
  }

  // A woken agent is listed as an agent again at once: its labels go now, not at the next round.
  tidy(cx) {
    if (checking()) return;
    for (const address of woken(terminals(), agents(), Date.now())) {
      if (this.forgetting.has(address)) continue;
      this.forgetting.add(address);
      cx.spawn(async (cx) => {
        try {
          await forget(address, tools(cx));
        } finally {
          this.forgetting.delete(address);
        }
      });
    }
  }

  // What this bar's menu asked for.
  follow(cx) {
    const ask = shared(ASK);
    if (!ask || !(ask.n > this.seen) || ask.to !== this.me) return;
    this.seen = ask.n;
    if (ask.op === "sleep") return this.work(cx, ask.days);
    const list = sleepers(terminals(), agents()).filter((s) => ask.op === "wake-all" || s.address === ask.address);
    this.waking = cx.spawn(async (cx) => {
      for (const s of list) await wake(s, tools(cx));
    });
  }

  render(cx) {
    this.follow(cx);
    this.tidy(cx);
    const t = theme();
    const list = sleepers(terminals(), agents());
    const days = readDays(shared(SETTINGS));
    const mb = list.reduce((s, x) => s + x.mb, 0);
    const text = list.length ? `${list.length} asleep · ${size(mb)}` : days ? `naps after ${days}d` : "naps off";
    const open = () => openOverlay({ mod: MOD, kind: "popup", width: 320, height: menuHeight(list.length), props: { role: "menu", bar: this.me } });
    if (props()?.look === "sidebar") return this.inSidebar(t, list.length > 0, text, open);
    return h_flex().id("nap").size_full().pl(10).pr(14).gap(6).items_center().justify_end()
      .bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(list.length ? t.muted : t.dim)
      .cursor_pointer().hover((s) => s.text_color(t.foreground))
      .on_click(open)
      .child(svg(MOON).size(13).flex_none())
      .child(div().min_w(0).truncate().child(text));
  }

  // In a sidebar, as props { "look": "sidebar" } asks (Herdr's 0.1.19 layout has no status
  // row): a row like the machines button under it; on the rail, the moon alone.
  inSidebar(t, sleeping, text, open) {
    const rail = (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;
    // A hairline over it, like the footer's: a long list ends here instead of running into it.
    return h_flex().id("nap").size_full().px(8).items_center().bg(t.chrome).border_t(1).border_color(t.border)
      .when(rail, (el) => el.px(0).justify_center())
      .child(h_flex().id("nap-row").h(28).min_w(0).px(8).gap(9).items_center().rounded(7)
        .text_size(12.5).text_color(sleeping ? t.muted : t.dim).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click(open)
        .when(rail, (el) => el.px(6).tooltip(text))
        .child(svg(MOON).size(15).flex_none())
        .when(!rail, (el) => el.child(div().min_w(0).truncate().child(text))));
  }
}

// A popup is as tall as its items; this is only the most.
function menuHeight(sleeping) {
  const rows = Math.min(sleeping, LIST) + (sleeping > 1 ? 1 : 0) + 2;
  return 10 + ROW * rows + 9 * 2 + 36;
}

// Herdr's menu look (↑/↓ move, Enter runs, Esc closes), then a row to pick the days.
class Menu {
  init(_p, cx) {
    this.at = 0;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  ask(op, extra = {}) {
    setShared(ASK, { n: (shared(ASK)?.n ?? 0) + 1, to: props()?.bar, op, ...extra });
  }

  items() {
    const now = Date.now();
    const days = readDays(shared(SETTINGS));
    const names = new Map(spaces().map((s) => [s.id, s.name]));
    const list = sleepers(terminals(), agents());
    const items = list.slice(0, LIST).map((s) => ({
      label: s.title,
      icon: MOON,
      hint: [names.get(s.space), ago(s.at, now)].filter(Boolean).join(" · "),
      act: () => {
        this.ask("wake", { address: s.address });
        run("pane.focus", { terminal: s.address });
      },
    }));
    if (list.length > 1) items.push({ label: `Wake all ${list.length}`, icon: SUN, act: () => this.ask("wake-all") });
    const sleepNow = [
      ...(days ? [{ label: `Sleep agents idle ${days}+ days now`, icon: MOON, act: () => this.ask("sleep", { days }) }] : []),
      { label: "Sleep every idle agent now", icon: MOON, act: () => this.ask("sleep", { days: 0 }) },
    ];
    sleepNow[0].line = items.length > 0;
    return [...items, ...sleepNow];
  }

  choose(it) {
    closeOverlay(props()?.overlay);
    it?.act();
  }

  render() {
    const t = theme();
    const list = this.items();
    const days = readDays(shared(SETTINGS));
    const rule = () => div().mx(7).my(4).h(1).bg(t.border);
    return v_flex().id("menu").track_focus(this.handle).w_full().min_h(0).p(5).bg(t.popover).text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === "enter") return this.choose(list[this.at]);
        else if (e.key === "escape") closeOverlay(props()?.overlay);
        else return;
        cx.notify();
      })
      .children(list.map((it, i) => v_flex()
        .when(i > 0 && Boolean(it.line), (el) => el.child(rule()))
        .child(h_flex().id(`mi-${i}`).h(ROW).px(8).gap(9).rounded(7).items_center().text_color(t.foreground)
          .when(i === this.at, (el) => el.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .on_click(() => this.choose(it))
          .child(svg(it.icon).size(14).flex_none().text_color(t.muted))
          .child(div().flex_1().min_w(0).truncate().child(it.label))
          .child(div().flex_none().max_w(130).truncate().text_size(11).text_color(t.dim).child(it.hint ?? "")))))
      .child(rule())
      .child(h_flex().h(36).px(8).gap(5).items_center().text_color(t.muted)
        .child(div().flex_1().child("Nap after"))
        .children([...DAYS, 0].map((d) => h_flex().id(`d-${d}`).h(24).px(8).items_center().rounded(6).text_size(11.5)
          .border_1().border_color(d === days ? t.accent : t.border).text_color(d === days ? t.foreground : t.muted)
          .cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => {
            setShared(SETTINGS, d);
            cx.notify();
          })
          .child(d ? `${d}d` : "Never"))));
  }
}

export default class AgentNap extends View {
  init(p, cx) {
    this.role = props()?.role === "menu" ? new Menu() : new Bar();
    this.role.init(p, cx);
  }

  render(cx) {
    return this.role.render(cx);
  }

  close(cx) {
    this.role.close?.(cx);
  }
}
