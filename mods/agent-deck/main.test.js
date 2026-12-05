// Drives the real View in main.js against stub gpui-kit / gpui-base / herdr modules, to
// check what it does at the host boundary: storage, subprocesses, notify, review writes.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const STUBS = {
  "gpui-kit": `const h = globalThis.__deck; export class View {} export const div = () => h.el(); export const image = () => h.el(); export const svg = () => h.el();`,
  "gpui-base": `const h = globalThis.__deck; export const v_flex = () => h.el(); export const h_flex = () => h.el();
    export const ScrollHandle = { new: () => ({ scroll_to_item: (i) => h.scrolled.push(i) }) };`,
  herdr: `const h = globalThis.__deck;
    export const terminals = () => h.terminals; export const agents = () => h.agents; export const panes = () => h.panes;
    export const spaces = () => []; export const theme = () => new Proxy({}, { get: () => "#808080" });
    export const settings = () => ({ zoom: 1 }); export const home = () => "/Users/me"; export const props = () => null;
    export const run = (...a) => h.ran.push(a); export const closeOverlay = () => {}; export const notify = (n) => h.toasts.push(n);
    export const nextCommand = () => new Promise(() => {}); export const knownAgents = async () => h.known;
    export const checking = () => h.checking; export const window = () => h.window;
    export const hc = (args) => { h.hcCalls.push(args); return h.hc(args); };`,
};
const hooks = `const STUBS = ${JSON.stringify(STUBS)};
export async function resolve(spec, ctx, next) {
  if (Object.hasOwn(STUBS, spec)) return { url: "data:text/javascript," + encodeURIComponent(STUBS[spec]), shortCircuit: true };
  return next(spec, ctx);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const T0 = 1796481200000;
const h = (globalThis.__deck = {});
globalThis.localStorage = { getItem: () => null, setItem: () => h.writes++, removeItem: () => h.writes++ };

function el() {
  const p = new Proxy(function () {}, {
    get: (_, k) => (k === "when" ? (cond, f) => (cond ? f(p) : p) : () => p),
  });
  return p;
}

function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

function term(address, over = {}) {
  return { address, created_ms: 1, state: "live", status: "done", reported: true, turn: 2, labels: {}, parent: null, program: null, ...over };
}

function reset(over = {}) {
  Object.assign(h, {
    el,
    terminals: [],
    agents: [],
    panes: [],
    known: [{ key: "claude", run: ["claude"] }],
    checking: false,
    window: { visible: true },
    scrolled: [],
    ran: [],
    toasts: [],
    hcCalls: [],
    writes: 0,
    hc: async () => ({ code: 0, stdout: "{}", stderr: "" }),
    ...over,
  });
}

function makeCx(state) {
  const cx = {
    focus_handle: () => ({ focus() {} }),
    timer: { every: (ms, fn) => state.timers.push({ ms, fn }), after: (ms, fn) => state.timers.push({ ms, fn, once: true }) },
    spawn: (fn) => state.tasks.push(fn(cx)),
    notify: () => state.notifies++,
    stop_propagation() {},
  };
  return cx;
}

const { default: Deck } = await import("./main.js");

function mount() {
  const state = { timers: [], tasks: [], notifies: 0 };
  const cx = makeCx(state);
  const view = new Deck();
  view.init({}, cx);
  const tick = () => state.timers.find((t) => t.ms === 1000)?.fn(cx);
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  };
  return { view, cx, state, tick, settle };
}

test("F12/D4: init under check starts no timers or tasks; render never writes storage or runs hc", () => {
  reset({ checking: true });
  const { view, state } = mount();
  assert.equal(state.timers.length, 0);
  assert.equal(state.tasks.length, 0);
  reset({ terminals: [term("t1"), term("t2", { status: "working", turn: 0 })] });
  view.render();
  view.render();
  assert.equal(h.writes, 0);
  assert.deepEqual(h.hcCalls, []);
  assert.equal(view.deck.counts.review, 1);
});

test("F08: a hidden window gets no redraws and no clock fetches; showing it resumes them", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: T0 });
  reset({ terminals: [term("t1")], window: { visible: false } });
  h.hc = async () => ({ code: 0, stdout: JSON.stringify({ ...term("t1"), status: { state: "done" }, status_ms: T0 - 5 * 60000 }) });
  const { view, state, tick, settle } = mount();
  view.render();
  for (let i = 0; i < 120; i++) {
    t.mock.timers.tick(1000);
    tick();
  }
  await settle();
  assert.equal(state.notifies, 0);
  assert.deepEqual(h.hcCalls, []);

  h.window = { visible: true };
  tick();
  await settle();
  assert.deepEqual(h.hcCalls, [["get", "t1", "--json"]]);
  assert.ok(state.notifies >= 1);
  view.render();
  assert.equal(view.deck.lanes[1].cards[0].age, "7m");

  const before = state.notifies;
  tick();
  await settle();
  assert.equal(state.notifies, before);
  t.mock.timers.tick(60000);
  tick();
  assert.equal(state.notifies, before + 1);
});

test("F02: an older write's late failure leaves a newer write's pending entry alone", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: T0 });
  reset({ terminals: [term("t1", { turn: 2 })] });
  const writes = [];
  h.hc = (args) => {
    if (args[0] !== "label") return Promise.resolve({ code: 1, stdout: "", stderr: "" });
    const d = deferred();
    writes.push({ args, ...d });
    return d.promise;
  };
  const { view, cx, tick, settle } = mount();
  view.render();
  view.command("review:t1", cx);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].args, ["label", "t1", "deck.reviewed=2"]);

  t.mock.timers.tick(60000);
  tick();
  view.render();
  assert.equal(view.deck.lanes[3].cards[0].pending, true, "an in-flight write does not time out");
  view.command("review:t1", cx);
  assert.equal(writes.length, 1, "no second write while the first is in flight");

  h.terminals = [term("t1", { turn: 3, labels: { "deck.reviewed": "2" } })];
  tick();
  view.render();
  view.command("review:t1", cx);
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1].args, ["label", "t1", "deck.reviewed=3"]);

  writes[0].resolve({ code: 1, stdout: "", stderr: "boom" });
  await settle();
  view.render();
  const card = view.deck.lanes.flatMap((l) => l.cards)[0];
  assert.equal(card.pending, true);
  assert.equal(card.lane, "idle");
  assert.deepEqual(h.toasts, []);

  writes[1].resolve({ code: 0, stdout: "", stderr: "" });
  await settle();
  t.mock.timers.tick(6000);
  tick();
  assert.equal(h.toasts.length, 1, "a write that succeeded but never echoed is reported");
  assert.match(h.toasts[0].body, /did not come back/);
});

test("F03: a review is not written when its address now holds another terminal", async () => {
  reset({ terminals: [term("t1", { created_ms: 1 })] });
  const { view, cx, settle } = mount();
  view.render();
  h.terminals = [term("t1", { created_ms: 2 })];
  view.command("review:t1", cx);
  await settle();
  assert.deepEqual(h.hcCalls, []);
  assert.equal(h.toasts.length, 1);
});

test("F06: moving the selection reveals it in its lane, and in the one flat narrow list", () => {
  reset({ terminals: Array.from({ length: 5 }, (_, i) => term(`b${i}`, { status: "blocked", created_ms: i + 1 })).concat([term("d1", { created_ms: 9 })]) });
  const { view, cx } = mount();
  view.render();
  view.command("move:down", cx);
  view.command("move:down", cx);
  assert.deepEqual(h.scrolled, [1, 2]);

  view.width = 500;
  view.render();
  h.scrolled = [];
  for (let i = 0; i < 3; i++) view.command("move:down", cx);
  assert.deepEqual(h.scrolled, [4, 5, 7], "lane headers are rows of the flat list too");
});

test("D3: a paned known agent that never reported shows once knownAgents answers", async () => {
  const silent = term("t9", { status: null, reported: false, turn: 0, program: { key: "claude", name: "Claude Code", agent: false } });
  reset({ terminals: [silent], panes: [{ pane: "p9", terminal: "t9", program: silent.program }] });
  const { view, tick, settle } = mount();
  view.render();
  assert.equal(view.deck.counts.needs, 0);
  tick();
  await settle();
  view.render();
  assert.equal(view.deck.counts.needs, 1);
  assert.equal(view.deck.lanes[0].cards[0].phase, "nostatus");
});
