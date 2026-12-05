import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildDeck,
  settlePending,
  startReview,
  finishReview,
  clockFromGet,
  keepCurrent,
  laneComparator,
  agentNamesOf,
  reviewedTurn,
  incarnation,
  episodeKey,
  move,
  jumpOf,
  tellingTitle,
  modelOf,
  repoOf,
  age,
  summary,
  MAX_CHILDREN,
} from "./model.js";

const HOME = "/Users/me";
const NOW = 1796481200000;
const MIN = 60000;
const CREATED = 1796426521702;

const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: false, tile: "#1c1d21", color: "#ffffff", shell: false, agent: true };
const SILENT_CLAUDE = { ...CLAUDE, agent: false };
const ZSH = { key: "shell", name: "zsh", icon: null, tint: true, tile: null, color: null, shell: true, agent: false };
const KNOWN = agentNamesOf([
  { key: "claude", run: ["claude"] },
  { key: "codex", run: ["codex", "--no-daemon"] },
  { key: "cursor", run: ["agent"] },
]);

function term(address, over = {}) {
  const { status = "idle", msg, kind, ...rest } = over;
  return {
    address,
    argv: ["/bin/zsh", "-l"],
    created_ms: CREATED,
    cwd: `${HOME}/dev/src/github.com/me/agent-home/notes`,
    foreground: { argv: ["claude"], cwd: `${HOME}/dev/src/github.com/me/agent-home`, name: "2.1.336", pid: 1884 },
    labels: { "herdr.seen": "1", "herdr.space": "sp42b9", "herdr.tab": "tb4d1e", where: "agent-home / 1" },
    name: null,
    parent: null,
    template: null,
    state: "live",
    reported: status != null,
    turn: 1,
    title: "Herdr Agentダッシュボード",
    status,
    status_ms: null,
    report: status == null ? null : { app: "claude-code", state: status, ...(msg ? { msg } : {}), ...(kind ? { kind } : {}) },
    program: CLAUDE,
    ...rest,
  };
}

function child(address, parent, over = {}) {
  return term(address, {
    argv: ["claude", "--model", "opus", "--effort", "high", "--permission-mode", "auto", "You are a research worker for the dashboard.\nRead DESIGN.md first."],
    foreground: { argv: ["claude", "--model", "opus"], cwd: `${HOME}/dev/src/github.com/me/agent-home`, name: "2.1.337", pid: 3722 },
    labels: { where: "agent-home / 1" },
    parent,
    title: "Herdr agent dashboard platform",
    ...over,
  });
}

function agent(address, over = {}) {
  return {
    address,
    pane: `pa-${address}`,
    space: "sp42b9",
    space_name: "agent-home",
    tab: "tb4d1e",
    tab_index: 1,
    tab_name: "1",
    status: "idle",
    since: null,
    app: "claude-code",
    program: CLAUDE,
    title: "Herdr Agentダッシュボード",
    pane_name: null,
    seq: 1,
    pinned: false,
    focused: false,
    ...over,
  };
}

function pane(terminal, over = {}) {
  return {
    pane: `pa-${terminal}`,
    terminal,
    tab: "tb4d1e",
    title: "",
    name: null,
    cwd: `${HOME}/dev/src/github.com/me/agent-home`,
    branch: "main",
    status: "idle",
    app: "claude-code",
    program: CLAUDE,
    focused: false,
    zoomed: false,
    movable: false,
    ...over,
  };
}

const SPACES = [
  {
    id: "sp42b9",
    index: 1,
    name: "agent-home",
    named: false,
    folder: `${HOME}/dev/src/github.com/me/agent-home`,
    machine: null,
    branch: "main",
    active: true,
    status: "working",
    tabs: [{ id: "tb4d1e", index: 1, name: "1", named: false, active: true, status: "working", panes: 1, zoomed: false, settled: false, settled_at: null, changed_at: null, working_since: null }],
  },
  {
    id: "sp6b18",
    index: 2,
    name: "photo-site",
    named: false,
    folder: `${HOME}/dev/src/github.com/me/slideshow-app`,
    machine: null,
    branch: "main",
    active: false,
    status: "idle",
    tabs: [{ id: "tb959f", index: 1, name: "トップページの仕上げ", named: true, active: true, status: "idle", panes: 2, zoomed: false, settled: false, settled_at: null, changed_at: null, working_since: null }],
  },
];

function deck(terms, extra = {}) {
  const paned = terms.filter((t) => !t.parent && t.state === "live");
  return buildDeck({
    terminals: terms,
    agents: extra.agents ?? paned.filter((t) => t.status != null).map((t) => agent(t.address, { status: t.status === "done" ? "idle" : t.status })),
    panes: extra.panes ?? paned.map((t) => pane(t.address, { status: t.status })),
    spaces: SPACES,
    now: NOW,
    home: HOME,
    agentNames: KNOWN,
    ...extra,
  });
}

const all = (d) => d.lanes.flatMap((l) => l.cards);
const laneOf = (d, address) => d.lanes.find((l) => l.cards.some((c) => c.address === address))?.id ?? null;
const cardOf = (d, address) => all(d).find((c) => c.address === address);
const addresses = (lane) => lane.cards.map((c) => c.address);
const key = (address, created = CREATED) => `${address}@${created}`;

test("a blocked root lands in Needs you with its kind and message", () => {
  const d = deck([term("t1h", { status: "blocked", kind: "permission", msg: "approve Bash: rm -rf dist" })]);
  assert.equal(laneOf(d, "t1h"), "needs");
  assert.deepEqual(cardOf(d, "t1h").line, { tone: "blocked", label: "Approval", from: null, text: "approve Bash: rm -rf dist" });
  assert.equal(d.counts.needs, 1);
});

test("an errored root reads Failed", () => {
  const d = deck([term("t1h", { status: "error", msg: "API overloaded" })]);
  assert.equal(laneOf(d, "t1h"), "needs");
  assert.equal(cardOf(d, "t1h").line.label, "Failed");
});

test("a blocked child rolls up to its root and the card names the child", () => {
  const d = deck([
    term("t1h", { status: "working", msg: "実装ワーカーたちの報告を待つ" }),
    child("t1j", "t1h", { name: "dash-web", status: "working", msg: "Searching for herdr mod kanban" }),
    child("t1k", "t1h", { name: "dash-api", status: "blocked", kind: "question", msg: "answer: which store? (label · file)" }),
  ]);
  assert.equal(laneOf(d, "t1h"), "needs");
  const c = cardOf(d, "t1h");
  assert.equal(c.line.from, "dash-api");
  assert.equal(c.line.label, "Question");
  assert.equal(c.line.text, "answer: which store? (label · file)");
  assert.deepEqual(c.children.map((k) => [k.name, k.tone, k.last]), [["dash-web", "working", false], ["dash-api", "blocked", true]]);
});

test("a blocked grandchild rolls up too", () => {
  const d = deck([
    term("t1h", { status: "working" }),
    child("t1j", "t1h", { name: "lead-2", status: "working" }),
    child("t1n", "t1j", { name: "deep", status: "error" }),
  ]);
  assert.equal(laneOf(d, "t1h"), "needs");
  assert.equal(cardOf(d, "t1h").line.from, "deep");
  assert.deepEqual(cardOf(d, "t1h").children.map((k) => k.depth), [0, 1]);
});

test("done but glanced stays in To review until deck.reviewed reaches the turn", () => {
  const t11 = term("t11", { status: "done", turn: 5, title: "写真サイトのトップページ改修", labels: { "herdr.seen": "5", "herdr.tab": "tb959f" } });
  const glanced = { agents: [agent("t11", { status: "idle", tab: "tb959f" })] };
  assert.equal(laneOf(deck([t11], glanced), "t11"), "review");
  assert.equal(laneOf(deck([{ ...t11, labels: { ...t11.labels, "deck.reviewed": "4" } }], glanced), "t11"), "review");
  const d = deck([{ ...t11, labels: { ...t11.labels, "deck.reviewed": "5" } }], glanced);
  assert.equal(laneOf(d, "t11"), "idle");
  assert.deepEqual(cardOf(d, "t11").review, { action: "unreview", value: "" });
});

test("a new turn resurfaces a reviewed agent", () => {
  const base = { status: "done", labels: { "deck.reviewed": "5", "herdr.tab": "tb959f" } };
  assert.equal(laneOf(deck([term("t11", { ...base, turn: 5 })]), "t11"), "idle");
  assert.equal(laneOf(deck([term("t11", { ...base, status: "working", turn: 5 })]), "t11"), "working");
  assert.equal(laneOf(deck([term("t11", { ...base, turn: 6 })]), "t11"), "review");
});

test("the review control writes the current turn", () => {
  const d = deck([term("t1g", { status: "done", turn: 10 })]);
  assert.deepEqual(cardOf(d, "t1g").review, { action: "review", value: "10" });
});

test("turn 0 at rest goes to Idle with nothing to review", () => {
  const d = deck([term("t20", { status: "idle", turn: 0 })]);
  assert.equal(laneOf(d, "t20"), "idle");
  assert.equal(cardOf(d, "t20").review, null);
});

test("F04: only a whole non-negative decimal integer counts as a reviewed turn", () => {
  for (const v of [undefined, null, "", "abc", "2oops", "2e3", "-1", "1.5", " 2", "2 ", "0x2", "99999999999999999999"]) assert.equal(reviewedTurn(v), 0, String(v));
  assert.equal(reviewedTurn("0"), 0);
  assert.equal(reviewedTurn("2"), 2);
  assert.equal(reviewedTurn("010"), 10);
  for (const bad of ["2oops", "2e3", "1.9"]) {
    const d = deck([term("t1g", { status: "done", turn: 2, labels: { "deck.reviewed": bad } })]);
    assert.equal(laneOf(d, "t1g"), "review", bad);
  }
});

test("D3: a paned known agent that never reported shows muted in Needs you", () => {
  const silent = term("t21", { status: null, turn: 0, title: "", program: SILENT_CLAUDE, foreground: { argv: ["/Users/me/.local/bin/claude"], cwd: HOME, name: "2.1.336", pid: 1 } });
  const panes = [pane("t21", { status: null, app: null, program: SILENT_CLAUDE })];
  const d = deck([silent], { agents: [], panes });
  assert.equal(laneOf(d, "t21"), "needs");
  const c = cardOf(d, "t21");
  assert.equal(c.phase, "nostatus");
  assert.equal(c.muted, true);
  assert.equal(c.line.label, "No status");

  const unknownProgram = { key: "program", name: "agent-x", agent: false };
  const byCommand = term("t23", { status: null, turn: 0, program: unknownProgram, foreground: { argv: ["agent"], cwd: HOME, name: "node", pid: 2 } });
  assert.equal(laneOf(deck([byCommand], { agents: [], panes: [pane("t23", { status: null, program: unknownProgram })] }), "t23"), "needs");

  assert.equal(deck([silent], { agents: [], panes, agentNames: new Set() }).order.length, 0);
});

test("a paned shell that never reported is not a card", () => {
  const shell = term("t12", { status: null, turn: 0, title: "clear | ", program: ZSH, foreground: { argv: ["/bin/zsh", "-l"], cwd: HOME, name: "zsh", pid: 1 } });
  const d = deck([shell], { agents: [], panes: [pane("t12", { status: null, program: ZSH })] });
  assert.equal(d.order.length, 0);
});

test("a paned agent that cleared its status is not a card", () => {
  const cleared = term("t22", { status: null, reported: true, turn: 3, program: SILENT_CLAUDE });
  assert.equal(deck([cleared], { agents: [], panes: [pane("t22", { status: null })] }).order.length, 0);
});

test("a no-status card sorts after real blockers", () => {
  const d = deck(
    [term("t21", { status: null, turn: 0, program: SILENT_CLAUDE }), term("t1h", { status: "blocked", kind: "auth" })],
    { agents: [agent("t1h", { status: "blocked" })], panes: [pane("t21", { status: null, program: SILENT_CLAUDE }), pane("t1h")] },
  );
  assert.deepEqual(addresses(d.lanes[0]), ["t1h", "t21"]);
  assert.equal(cardOf(d, "t1h").line.label, "Sign-in");
});

test("sub-agents never become cards", () => {
  const d = deck([
    term("t1h", { status: "working" }),
    child("t1j", "t1h", { name: "dash-web", status: "done", turn: 3 }),
    child("t1k", "t1h", { name: "dash-api", status: "idle", turn: 1 }),
  ]);
  assert.deepEqual(d.order, [key("t1h")]);
  assert.equal(cardOf(d, "t1h").children.length, 2);
  assert.equal(cardOf(d, "t1h").children[0].tone, "idle");
});

test("an orphan whose parent finished becomes its own card", () => {
  const d = deck([term("t1h", { status: "done", state: "finished" }), child("t1j", "t1h", { name: "dash-web", status: "working", title: "" })]);
  assert.deepEqual(d.order, [key("t1j")]);
  assert.equal(cardOf(d, "t1j").title, "dash-web");
});

test("finished terminals are ignored, as roots and as children", () => {
  const d = deck([
    term("t16", { status: "done", turn: 3, state: "finished" }),
    term("t1h", { status: "idle", turn: 0 }),
    child("t1c", "t1h", { status: "blocked", state: "finished" }),
  ]);
  assert.deepEqual(d.order, [key("t1h")]);
  assert.equal(laneOf(d, "t1h"), "idle");
  assert.equal(cardOf(d, "t1h").children.length, 0);
});

test("F07: a blocked child of a cleared ancestor is promoted to a card", () => {
  const d = deck([term("tA", { status: null, reported: true }), child("tB", "tA", { name: "worker", status: "blocked", kind: "permission" })]);
  assert.deepEqual(d.order, [key("tB")]);
  assert.equal(d.counts.needs, 1);
});

test("F07: reporting workers under a plain shell are promoted", () => {
  const shell = term("t12", { status: null, turn: 0, program: ZSH, foreground: { argv: ["/bin/zsh"], cwd: HOME, name: "zsh", pid: 1 } });
  const d = deck([shell, child("tW1", "t12", { name: "w1", status: "working" }), child("tW2", "tW1", { name: "w2", status: "error" })], {
    agents: [],
    panes: [pane("t12", { status: null, program: ZSH })],
  });
  assert.deepEqual(d.order, [key("tW1")]);
  assert.equal(laneOf(d, "tW1"), "needs");
  assert.equal(cardOf(d, "tW1").line.from, "w2");
});

test("F07: a silent terminal between a card and a worker keeps the worker under the card", () => {
  const d = deck([
    term("t1h", { status: "working" }),
    child("tS", "t1h", { name: "dev-server", status: null, program: ZSH }),
    child("tW", "tS", { name: "worker", status: "blocked" }),
  ]);
  assert.deepEqual(d.order, [key("t1h")]);
  assert.deepEqual(cardOf(d, "t1h").children.map((k) => [k.name, k.depth]), [["dev-server", 0], ["worker", 1]]);
  assert.equal(laneOf(d, "t1h"), "needs");
});

test("F07: parent cycles are cut at their oldest member, which becomes the card", () => {
  const self = deck([term("tS", { status: "blocked", parent: "tS" })]);
  assert.deepEqual(self.order, [key("tS")]);

  const a = term("tA", { status: "blocked", parent: "tB", created_ms: 2 });
  const b = term("tB", { status: "working", parent: "tA", created_ms: 1 });
  for (const terms of [[a, b], [b, a]]) {
    const d = deck(terms, { agents: [], panes: [] });
    assert.deepEqual(d.order, [key("tB", 1)]);
    assert.equal(laneOf(d, "tB"), "needs");
    assert.deepEqual(cardOf(d, "tB").children.map((k) => k.address), ["tA"]);
  }

  const c3 = [term("tX", { status: "idle", turn: 0, parent: "tZ", created_ms: 5 }), term("tY", { status: "working", parent: "tX", created_ms: 3 }), term("tZ", { status: "done", parent: "tY", created_ms: 4 })];
  const d3 = deck(c3, { agents: [], panes: [] });
  assert.deepEqual(d3.order, [key("tY", 3)]);
  assert.deepEqual(cardOf(d3, "tY").children.map((k) => k.address), ["tZ", "tX"]);
});

test("F05: a blocked child past the first six still gets a row", () => {
  const kids = Array.from({ length: 9 }, (_, i) => child(`c${i}`, "t1h", { name: `w${i}`, status: i === 8 ? "blocked" : "working" }));
  const d = deck([term("t1h", { status: "working" }), ...kids]);
  const c = cardOf(d, "t1h");
  assert.equal(c.line.from, "w8");
  assert.equal(c.children.length, MAX_CHILDREN);
  assert.ok(c.children.some((k) => k.address === "c8" && k.tone === "blocked"));
  assert.equal(c.more, 3);
  assert.equal(c.expandable, true);
  assert.equal(c.children.at(-1).last, true);
});

test("F05: a blocked descendant deep in a subtree keeps its ancestor rows", () => {
  const kids = Array.from({ length: 7 }, (_, i) => child(`c${i}`, "t1h", { name: `w${i}`, status: "working" }));
  const deep = [child("g1", "c6", { name: "g1", status: "working" }), child("g2", "g1", { name: "g2", status: "error" })];
  const c = cardOf(deck([term("t1h", { status: "working" }), ...kids, ...deep]), "t1h");
  const shown = c.children.map((k) => k.address);
  assert.ok(["c6", "g1", "g2"].every((a) => shown.includes(a)), shown.join());
  assert.equal(c.children.length, MAX_CHILDREN);
  assert.equal(c.more, 3);
});

test("F05: every blocked descendant is kept even past the budget, and expanding shows all", () => {
  const kids = Array.from({ length: 10 }, (_, i) => child(`c${i}`, "t1h", { name: `w${i}`, status: i >= 2 ? "blocked" : "working" }));
  const terms = [term("t1h", { status: "working" }), ...kids];
  const c = cardOf(deck(terms), "t1h");
  assert.deepEqual(c.children.map((k) => k.address), ["c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9"]);
  assert.equal(c.more, 2);
  const open = cardOf(deck(terms, { expanded: new Set([key("t1h")]) }), "t1h");
  assert.equal(open.children.length, 10);
  assert.equal(open.more, 0);
  assert.equal(open.expanded, true);
});

test("an at-rest root with a working child: To review counts from the root, Working from the child", () => {
  const root = term("t1h", { status: "idle", turn: 2, labels: { "deck.reviewed": "2" } });
  const kid = child("t1j", "t1h", { name: "dash-web", status: "working", msg: "Editing main.js" });
  const agents = [agent("t1h", { since: NOW - 3 * MIN })];
  const clocks = { [episodeKey(kid)]: NOW - 40 * MIN };
  const d = deck([root, kid], { agents, clocks });
  assert.equal(laneOf(d, "t1h"), "working");
  assert.equal(cardOf(d, "t1h").line.text, "1 sub-agent working");
  assert.equal(cardOf(d, "t1h").age, "40m");
  const unreviewed = deck([{ ...root, labels: {} }, kid], { agents, clocks });
  assert.equal(laneOf(unreviewed, "t1h"), "review");
  assert.equal(cardOf(unreviewed, "t1h").age, "3m");
  assert.equal(cardOf(unreviewed, "t1h").line, null);
});

test("deck.wait shows Waiting on and sorts last in To review", () => {
  const d = deck(
    [term("t30", { status: "done", turn: 2, created_ms: 1, labels: { "deck.wait": "PR review by sam" } }), term("t31", { status: "done", turn: 2, created_ms: 2 })],
    { agents: [agent("t30", { since: NOW - 60 * MIN }), agent("t31", { since: NOW - 5 * MIN })] },
  );
  assert.deepEqual(addresses(d.lanes[1]), ["t31", "t30"]);
  assert.deepEqual(cardOf(d, "t30").line, { tone: "wait", label: "Waiting on", text: "PR review by sam" });
});

function bulk() {
  const terms = [];
  const agents = [];
  const add = (a, status, minutes, created, over = {}) => {
    terms.push(term(a, { status, created_ms: created, turn: status === "done" ? 1 : 0, ...over }));
    agents.push(agent(a, { status, since: NOW - minutes * MIN }));
  };
  add("b1", "blocked", 40, 11);
  add("b2", "blocked", 30, 12);
  add("b3", "blocked", 20, 13);
  add("b4", "blocked", 10, 14);
  add("d1", "done", 50, 21);
  add("d2", "done", 25, 22);
  add("d3", "done", 5, 23);
  add("w1", "working", 60, 31);
  add("w2", "working", 15, 32);
  add("w3", "working", 2, 33);
  add("i1", "idle", 90, 41, { labels: { "deck.reviewed": "1" }, turn: 1 });
  add("i2", "idle", 9, 42, { labels: { "deck.reviewed": "1" }, turn: 1 });
  add("i3", "idle", 30, 43);
  return { terms, agents };
}

const EXPECTED = [["b1", "b2", "b3", "b4"], ["d1", "d2", "d3"], ["w3", "w2", "w1"], ["i2", "i3", "i1"]];

test("D1: lane order does not depend on input order or on the engine's sort", () => {
  const { terms, agents } = bulk();
  let seed = 7;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let round = 0; round < 40; round++) {
    const shuffled = [...terms].sort(() => rand() - 0.5);
    const d = deck(shuffled, { agents });
    assert.deepEqual(d.lanes.map(addresses), EXPECTED, `round ${round}`);
  }
});

test("D1: each lane comparator is a total order (antisymmetric and transitive)", () => {
  const { terms, agents } = bulk();
  const d = deck(terms, { agents });
  for (const lane of d.lanes) {
    const cmp = laneComparator(lane.id, NOW);
    const cs = lane.cards;
    for (const a of cs) {
      assert.equal(cmp(a, a), 0);
      for (const b of cs) {
        assert.equal(Math.sign(cmp(a, b)) + Math.sign(cmp(b, a)), 0, `${a.address}/${b.address}`);
        for (const c of cs) if (cmp(a, b) < 0 && cmp(b, c) < 0) assert.ok(cmp(a, c) < 0);
      }
    }
    const insertion = [];
    for (const c of [...cs].reverse()) {
      let i = 0;
      while (i < insertion.length && cmp(insertion[i], c) <= 0) i++;
      insertion.splice(i, 0, c);
    }
    assert.deepEqual(addresses({ cards: insertion }), addresses(lane));
  }
});

test("looking at a card never reorders it", () => {
  const { terms, agents } = bulk();
  const before = deck(terms, { agents });
  const looked = agents.map((a) => (a.address === "d2" ? { ...a, status: "idle", focused: true } : a));
  assert.deepEqual(deck(terms, { agents: looked }).order, before.order);
});

test("F01/D2: reopening after a whole new turn shows the new turn's clock", () => {
  const turn1 = term("t1", { status: "done", turn: 1 });
  const turn2 = { ...turn1, turn: 2 };
  const oldClock = { [episodeKey(turn1)]: NOW - 60 * MIN };
  const paneless = { agents: [], panes: [] };

  const reopened = deck([turn2], { ...paneless, clocks: oldClock });
  assert.equal(cardOf(reopened, "t1").since, null);
  assert.deepEqual(reopened.clocksWanted, [{ key: episodeKey(turn2), address: "t1" }]);
  const seeded = deck([turn2], { ...paneless, clocks: { ...oldClock, [episodeKey(turn2)]: NOW - MIN } });
  assert.equal(cardOf(seeded, "t1").age, "1m");

  const paned = deck([turn2], { agents: [agent("t1", { status: "done", since: NOW - MIN })], clocks: oldClock });
  assert.equal(cardOf(paned, "t1").age, "1m");
  assert.deepEqual(paned.clocksWanted, []);
});

test("a word that returns within one turn is fetched again, not reused", () => {
  const idle = term("t5", { status: "idle", turn: 2 });
  const blocked = { ...idle, status: "blocked" };
  let clocks = { [episodeKey(idle)]: NOW - 50 * MIN };
  clocks = keepCurrent(clocks, [blocked]);
  assert.deepEqual(clocks, {});
  const d = deck([idle], { agents: [], panes: [], clocks });
  assert.deepEqual(d.clocksWanted, [{ key: episodeKey(idle), address: "t5" }]);
});

test("a working run after a rest is a new episode with its own clock", () => {
  const first = term("t1h", { status: "working", turn: 1 });
  const again = { ...first, turn: 2 };
  assert.notEqual(episodeKey(first), episodeKey(again));
  const d = deck([again], { agents: [], panes: [], clocks: { [episodeKey(first)]: NOW - 90 * MIN } });
  assert.equal(cardOf(d, "t1h").age, null);
});

test("a blocked child's own clock drives the card's time", () => {
  const kid = child("t1k", "t1h", { status: "blocked" });
  const d = deck([term("t1h", { status: "working" }), kid], {
    agents: [agent("t1h", { status: "working", since: NOW - 40 * MIN })],
    clocks: { [episodeKey(kid)]: NOW - 2 * MIN },
  });
  assert.equal(cardOf(d, "t1h").age, "2m");
});

test("clockFromGet files the core answer under its episode and the address asked for", () => {
  const rec = { address: "t7", created_ms: 9, turn: 4, status: { app: "claude-code", state: "done" }, status_ms: NOW - 5 * MIN };
  assert.deepEqual(clockFromGet("vps/t7", rec), { key: "vps/t7@9|done|4", ms: NOW - 5 * MIN });
  assert.equal(clockFromGet("t7", { ...rec, status_ms: null }), null);
  assert.equal(clockFromGet("t7", { ...rec, status: null }), null);
});

test("F03: a reused address is a new terminal: no old pending, clock or echo", () => {
  const old = term("t1", { status: "done", turn: 9, created_ms: 100 });
  const reborn = term("t1", { status: "done", turn: 1, created_ms: 200 });
  const pending = { [incarnation(old)]: { address: "t1", value: "9", at: NOW, token: 1, done: true } };
  const clocks = { [episodeKey({ ...old, turn: 1 })]: NOW - 99 * MIN };

  const d = deck([reborn], { agents: [], panes: [], pending, clocks });
  assert.equal(laneOf(d, "t1"), "review");
  assert.equal(cardOf(d, "t1").pending, false);
  assert.equal(cardOf(d, "t1").since, null);

  const echoedOnReborn = { ...reborn, labels: { "deck.reviewed": "9" } };
  const r = settlePending(pending, [echoedOnReborn], NOW + 1000);
  assert.deepEqual(r.pending, {});
  assert.deepEqual(r.failed, []);

  assert.deepEqual(keepCurrent({ ...clocks, [episodeKey(reborn)]: 1 }, [reborn]), { [episodeKey(reborn)]: 1 });
  assert.equal(keepCurrent(clocks, []), clocks);
});

test("F02: a review write owns its pending entry by token", () => {
  const t = term("t1", { status: "done", turn: 2 });
  const card = cardOf(deck([t]), "t1");
  const k = card.key;

  let pending = startReview({}, card, 1, NOW);
  assert.equal(pending[k].value, "2");
  assert.equal(startReview(pending, card, 2, NOW), null);

  const timedOutInFlight = settlePending(pending, [t], NOW + 60000);
  assert.equal(timedOutInFlight.pending, pending);

  const lateFailure = finishReview(pending, k, 1, false);
  assert.deepEqual(lateFailure.pending, {});
  assert.equal(lateFailure.failed.token, 1);

  pending = finishReview(pending, k, 1, true, NOW + 30000).pending;
  assert.equal(pending[k].done, true);
  assert.equal(settlePending(pending, [t], NOW + 34000).pending, pending);
  const noEcho = settlePending(pending, [t], NOW + 36000);
  assert.deepEqual(noEcho.pending, {});
  assert.equal(noEcho.failed[0].token, 1);
});

test("F02: an old write that fails after a newer one started leaves the newer one alone", () => {
  const t2 = term("t1", { status: "done", turn: 2 });
  const a = startReview({}, cardOf(deck([t2]), "t1"), 1, NOW);
  const echoed = settlePending(a, [{ ...t2, labels: { "deck.reviewed": "2" } }], NOW + 100);
  assert.deepEqual(echoed.pending, {});

  const t3 = { ...t2, turn: 3, labels: { "deck.reviewed": "2" } };
  const b = startReview(echoed.pending, cardOf(deck([t3]), "t1"), 2, NOW + 200);
  const k = incarnation(t3);
  const aFails = finishReview(b, k, 1, false);
  assert.equal(aFails.pending, b);
  assert.equal(aFails.failed, null);
  assert.equal(aFails.pending[k].value, "3");
  assert.equal(finishReview(b, k, 1, true, NOW).pending, b);

  const bDone = finishReview(b, k, 2, true, NOW + 250).pending;
  assert.deepEqual(settlePending(bDone, [{ ...t3, labels: { "deck.reviewed": "3" } }], NOW + 300).pending, {});
});

test("pending review shows at once; un-review settles when the label is gone", () => {
  const t = term("t1g", { status: "done", turn: 10 });
  const card = cardOf(deck([t]), "t1g");
  const pending = startReview({}, card, 1, NOW);
  assert.equal(laneOf(deck([t], { pending }), "t1g"), "idle");
  assert.equal(cardOf(deck([t], { pending }), "t1g").pending, true);

  const reviewed = { ...t, labels: { "deck.reviewed": "10" } };
  const back = startReview({}, cardOf(deck([reviewed]), "t1g"), 2, NOW);
  assert.equal(back[incarnation(t)].value, "");
  assert.deepEqual(settlePending(back, [t], NOW).pending, {});
});

test("title prefers deck.task, then a telling title, then a named tab", () => {
  const tabbed = { labels: { "herdr.tab": "tb959f" } };
  assert.equal(cardOf(deck([term("t1", { ...tabbed, labels: { ...tabbed.labels, "deck.task": "トップページのデザイン" } })]), "t1").title, "トップページのデザイン");
  assert.equal(cardOf(deck([term("t1", { ...tabbed, title: "✳ 写真サイトのトップページ改修" })]), "t1").title, "写真サイトのトップページ改修");
  const d = deck([term("t1", { ...tabbed, title: "Claude Code" })], { agents: [agent("t1", { tab: "tb959f" })] });
  assert.equal(cardOf(d, "t1").title, "トップページの仕上げ");
  assert.equal(cardOf(deck([term("t1", { title: `${HOME}/dev` })]), "t1").title, "Claude Code");
});

test("meta reads repo · branch · program (model) from live pane data", () => {
  const t = term("t1g", { status: "done", turn: 10, foreground: { argv: ["/Users/me/.local/bin/claude", "--resume", "4d1c", "--model", "opus"], cwd: `${HOME}/dev/src/github.com/acme/billing-service`, name: "2.1.335", pid: 1 } });
  const d = deck([t], { panes: [pane("t1g", { cwd: `${HOME}/dev/src/github.com/acme/billing-service`, branch: "feat/hosting" })] });
  assert.equal(cardOf(d, "t1g").meta, "billing-service · feat/hosting · Claude Code (opus)");
});

test("an unseen done gets the new dot; jump targets the pane, else peeks", () => {
  const d = deck([term("t11", { status: "done", turn: 5 })], { agents: [agent("t11", { status: "done" })] });
  const c = cardOf(d, "t11");
  assert.equal(c.fresh, true);
  assert.deepEqual(jumpOf(c), { name: "pane.focus", args: { pane: "pa-t11" } });
  assert.deepEqual(jumpOf({ address: "t1k", pane: null }), { name: "terminal.peek", args: { terminal: "t1k" } });
});

test("keyboard movement walks columns when wide and one list when narrow", () => {
  const lanes = [
    { id: "needs", cards: [{ key: "a" }] },
    { id: "review", cards: [] },
    { id: "working", cards: [{ key: "b" }, { key: "c" }] },
    { id: "idle", cards: [{ key: "d" }] },
  ];
  assert.equal(move(lanes, null, "down", true), "a");
  assert.equal(move(lanes, "a", "right", true), "b");
  assert.equal(move(lanes, "c", "l", true), "d");
  assert.equal(move(lanes, "c", "left", true), "a");
  assert.equal(move(lanes, "b", "j", true), "c");
  assert.equal(move(lanes, "c", "down", true), "c");
  assert.equal(move(lanes, "a", "down", false), "b");
  assert.equal(move(lanes, "d", "down", false), "d");
  assert.equal(move([], "a", "down", true), null);
});

test("empty live data builds an empty deck", () => {
  const d = buildDeck({ now: NOW });
  assert.equal(d.summary, "0 need you · 0 to review · 0 working · 0 idle");
  assert.deepEqual(d.clocksWanted, []);
});

test("small helpers", () => {
  assert.equal(tellingTitle("clear | ", ZSH), "clear |");
  assert.equal(tellingTitle("user@host: ~", ZSH), null);
  assert.equal(modelOf(["claude", "--model=sonnet"]), "sonnet");
  assert.equal(modelOf(["claude"]), null);
  assert.equal(repoOf(HOME, HOME), "~");
  assert.equal(repoOf(`${HOME}/dev/agent-home/`, HOME), "agent-home");
  assert.equal(age(59 * 1000), "<1m");
  assert.equal(age(3 * 3600000), "3h");
  assert.equal(age(50 * 3600000), "2d");
  assert.equal(summary({ needs: 1, review: 3, working: 4, idle: 1 }), "1 needs you · 3 to review · 4 working · 1 idle");
  assert.deepEqual([...agentNamesOf([{ key: "codex", run: ["/opt/bin/codex", "--x"] }, {}])], ["codex"]);
});
