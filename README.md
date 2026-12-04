# Agent nap

A [Herdr](https://herdr.dev) mod: Claude Code agents that have been finished for days
go to sleep and stop holding memory (about 400–600 MB each, with their MCP servers).
They wake with one Enter, in the same pane, with the whole conversation.

![Agent nap](preview.png)

## What asleep means

Every hour it looks for Claude Code agents finished (idle or done) whose conversation
hasn't moved for longer than your setting, 7 days by default: the time of the last
message in its transcript counts, not the last look at it or a restart. For each one it:

1. reads the agent's session id from `~/.claude/sessions/<pid>.json`, and follows it to
   the session its conversation went on in, if Claude Code continued it in a new one;
2. sends `/exit`, so Claude Code ends and its shell stays in the pane, in its tab and space;
3. types `claude --resume <session>` at the prompt, without Enter.

Coming back to that tab, you press Enter. Or click the moon (in the sidebar or status bar) and pick it:
Herdr shows it and runs the line. Its labels on the terminal (`nap.session`, `nap.at`,
`nap.title`, `nap.mb`) keep the list in every Herdr window, and go once it's an agent again.

It leaves alone an agent that:

- is pinned, or in the tab on screen;
- is working or needs you;
- has a sub-agent or a background command still running (a dev server, a watcher);
- runs as the terminal's own program, not inside a shell (exiting would close the pane);
- has no saved conversation (a Claude Code nobody asked anything can't be resumed);
- is on another machine.

`hc send` waits rather than type over a draft you left in Claude's input.

The moon shows how many are asleep and the memory they had. Its menu wakes one or
all, puts agents to sleep now (those past your setting, or every finished one), and sets
the days: 3, 7, 14, 30 or never. A sleeper you wake (Enter in its tab, or from a list)
counts as an agent again as soon as Claude Code reports back.

With [spaces-powerusers](https://github.com/boianmihailov/herdr-mod-spaces-powerusers),
the Spaces sidebar puts a 💤 on spaces with an agent asleep.

## In the Agents list

A sleeper is a shell again, so Herdr's Agents list drops it. `mods/agents-nap` is that list
(Herdr 0.1.18's `agents`) with the sleepers back in: grouped by space, under their space
after its agents; by priority, in an **Asleep** section at the end. Each shows Claude
Code's faded icon, its tab name or its last title, how long it has been asleep and a moon.
A click shows it (Enter there wakes it); the sun on hover wakes it. They stay out of
`agent.next` and alt+number, and out of the narrow rail.

Like the list in Herdr's 0.1.19 layout, its heading counts the agents (and, grouped by space,
how many need you), and the layout's Helpers option (Settings › Look) sets whether an agent's
helpers start folded. A fold you make is kept across restarts.

![Sleeping agents in the Agents list: an Asleep section by priority, and under their space when grouped](agents-list.png)

It's a copy: it doesn't get Herdr's updates to the Agents list. After an upgrade, compare
with the shipped `agents` (the commit "herdr 0.1.18's agents mod as shipped" is the base).

**Claude Code deletes transcripts after 30 days** unless `cleanupPeriodDays` in
`~/.claude/settings.json` says otherwise. An agent asleep longer than that can't come back,
so raise it: `"cleanupPeriodDays": 730` keeps two years.

## Add it

Ask your agent in Herdr: *"Add the Herdr mod from https://github.com/boianmihailov/herdr-mod-agent-nap"*.
Or by hand:

```sh
git clone https://github.com/boianmihailov/herdr-mod-agent-nap.git
cp -R herdr-mod-agent-nap/mods/agent-nap ~/.config/herdr-app/mods/
herdr-app check ~/.config/herdr-app/mods/agent-nap
```

Then give it a place in your layout (a copy of `main`, see `herdr-app do layout.clone`).
Herdr's layout since 0.1.19 has no status row: put it in the sidebar, above the footer,
with the sidebar's look:

```json
{ "id": "nap", "type": "block", "size": { "px": 32 },
  "content": { "mod": "agent-nap", "props": { "look": "sidebar" } } },
```

Folded to the rail, it shows the moon alone. A layout from before 0.1.19 has a status
row: turn that block into a row with it on the right:

```json
{ "id": "status", "type": "row", "size": { "px": 28 }, "resizable": false, "children": [
  { "id": "status-main", "type": "block", "content": { "mod": "workspace-status" } },
  { "id": "nap", "type": "block", "content": { "mod": "agent-nap" }, "size": { "px": 190 } }
] }
```

It only works while shown: without the block, nothing sleeps. It runs `hc`, `ps` and
`find` (looking for the transcript under `~/.claude/projects`).

For sleepers in the Agents list, copy `mods/agents-nap` too and put it in the sidebar's
`agents` block of your layout: `"content": { "mod": "agents-nap" }`. To keep the list's
"idle for" times, copy `data/agents/store.json` to `data/agents-nap/store.json` (in
`~/.config/herdr-app`) before you switch. It runs `hc` to wake a sleeper.

## Working on it

```sh
ln -s "$PWD/mods/agent-nap" ~/.config/herdr-app/mods/agent-nap
bun test          # the tests
bun run reload    # after an edit: Herdr doesn't see changes behind a link on its own
```

`nap.js` holds the rules and the steps, given `hc` and the rest as arguments, so the
tests run them against a fake core. `main.js` is the status bar item and its menu.
In `agents-nap`, `asleep.js` finds the sleepers and places them; `main.js` draws them.

## License

Apache-2.0 ([LICENSE](LICENSE)). The moon and sun icons are from
[Lucide](https://lucide.dev), ISC ([LICENSE-Lucide.txt](LICENSE-Lucide.txt)).
