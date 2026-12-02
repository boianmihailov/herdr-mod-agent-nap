import { expect, test } from "bun:test";
import { asleep, resumeLine, place } from "../mods/agents-nap/asleep.js";

const SID = "0b1c2d3e-4f50-4617-8293-a4b5c6d7e8f9";
const term = (address: string, at: number, labels: Record<string, string> = {}, state = "live") => ({
  address,
  state,
  labels: { "nap.session": SID, "nap.at": String(at), "nap.title": "Fix the login form", "herdr.space": "s1", "herdr.tab": "b1", ...labels },
});

test("sleepers are live terminals with agent-nap's labels that aren't agents again, newest first", () => {
  const list = asleep([
    term("t1", 100),
    term("t2", 300, { "nap.title": "" }),
    term("t3", 200, {}, "finished"),
    term("t4", 400),
    term("t5", 500, { "nap.session": "; rm -rf ~" }),
    { address: "t6", state: "live", labels: { "herdr.space": "s1" } },
    term("vps/t7", 50, { "herdr.space": "r1", "herdr.tab": "rb" }),
  ], new Set(["t4"]));
  expect(list.map((s) => [s.address, s.at, s.title, s.space, s.tab])).toEqual([
    ["t2", 300, "", "s1", "b1"],
    ["t1", 100, "Fix the login form", "s1", "b1"],
    // Another machine's labels get its prefix, as spaces() names them.
    ["vps/t7", 50, "Fix the login form", "vps/r1", "vps/rb"],
  ]);
  expect(list.every((s) => s.asleep && !s.pinned && s.session === SID)).toBe(true);
});

test("the resume line only takes a session id", () => {
  expect(resumeLine(SID)).toBe(`claude --resume ${SID}`);
  expect(() => resumeLine("x; rm -rf ~")).toThrow();
});

test("grouped by space, a sleeper goes after its space's agents, or where its space comes", () => {
  const order = new Map([["a", 0], ["b", 1], ["c", 2], ["d", 3]]);
  const agents = [{ address: "t1", space: "a" }, { address: "t2", space: "a" }, { address: "t5", space: "c" }];
  const sleeping = [{ address: "z1", space: "a" }, { address: "z2", space: "b" }, { address: "z3", space: "d" }, { address: "z4", space: "b" }, { address: "z5", space: "gone" }];
  expect(place(agents, sleeping, order).map((r) => r.address)).toEqual(["t1", "t2", "z1", "z2", "z4", "t5", "z3", "z5"]);
  // Agents keep their order, whatever it is.
  const odd = [{ address: "t5", space: "c" }, { address: "t1", space: "a" }];
  expect(place(odd, [], order).map((r) => r.address)).toEqual(["t5", "t1"]);
});
