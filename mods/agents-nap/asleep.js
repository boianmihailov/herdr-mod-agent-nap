// The agents agent-nap put to sleep, as rows for the Agents list. A sleeper is a shell now,
// so it isn't in agents(): it's a live terminal carrying agent-nap's labels. A woken one
// is an agent again before its labels go, so `awake` (the agents' addresses) leaves it out.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function asleep(terminals, awake) {
  return terminals
    .filter((t) => t.state === "live" && UUID.test(t.labels?.["nap.session"] ?? "") && !awake.has(t.address))
    .map((t) => {
      // Labels name the space and tab as their machine does: another machine's get its prefix.
      const at = String(t.address).lastIndexOf("/");
      const id = (key) => (t.labels[key] ? (at < 0 ? "" : t.address.slice(0, at + 1)) + t.labels[key] : null);
      return {
        address: t.address,
        asleep: true,
        status: "asleep",
        pinned: false,
        session: t.labels["nap.session"],
        title: t.labels["nap.title"] || "",
        at: Number(t.labels["nap.at"]) || 0,
        space: id("herdr.space"),
        tab: id("herdr.tab"),
      };
    })
    .sort((a, b) => b.at - a.at);
}

// What agent-nap left typed at its prompt.
export function resumeLine(session) {
  if (!UUID.test(session)) throw new Error(`not a session id: ${session}`);
  return `claude --resume ${session}`;
}

// The list grouped by space: each sleeper after its space's agents, or where its space comes
// in `order` (space id to place) when none is awake. Agents keep their own order.
export function place(rows, sleeping, order) {
  const out = [...rows];
  const rank = (a) => order.get(a.space) ?? Infinity;
  for (const s of sleeping) {
    let at = -1;
    for (let i = 0; i < out.length; i++) if (out[i].space === s.space) at = i + 1;
    if (at < 0) {
      at = out.findIndex((a) => rank(a) > rank(s));
      if (at < 0) at = out.length;
    }
    out.splice(at, 0, s);
  }
  return out;
}
