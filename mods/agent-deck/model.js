// Pure view model for Agent Deck: live snapshots in, lanes of cards out.
// No herdr or gpui imports, so node --test can drive it with plain records.

export const LANES = [
  { id: "needs", title: "Needs you", empty: "Nothing needs you" },
  { id: "review", title: "To review", empty: "All caught up" },
  { id: "working", title: "Working", empty: "No agent is working" },
  { id: "idle", title: "Idle", empty: "No idle agents" },
];

export const REVIEWED = "deck.reviewed";
export const TASK = "deck.task";
export const WAIT = "deck.wait";
export const MAX_CHILDREN = 6;

const KIND = { permission: "Approval", question: "Question", auth: "Sign-in" };
const AT_REST = new Set(["idle", "done"]);
const ALARM = new Set(["blocked", "error"]);
const OLDEST_FIRST = new Set(["needs", "review"]);

const isLive = (t) => t?.state === "live";
const word = (t) => (typeof t?.status === "string" ? t.status : t?.status?.state ?? null);
const msgOf = (t) => clean(t?.report?.msg ?? t?.status?.msg) || null;
const kindOf = (t) => t?.report?.kind ?? t?.status?.kind ?? null;
const basename = (p) => (p ?? "").split(/[/\\]/).pop();

export function clean(s) {
  return (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").replace(/\s+/g, " ").trim();
}

// One terminal's life: an address can come back as another terminal, created_ms cannot.
export function incarnation(t) {
  return `${t.address}@${t.created_ms ?? 0}`;
}

// One stretch of one status word. turn rises whenever the word leaves working, so a
// word that comes back after a run is a different episode with its own status_ms.
export function episodeKey(t) {
  return `${incarnation(t)}|${word(t) ?? ""}|${Number(t.turn) || 0}`;
}

export function reviewedTurn(value) {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return 0;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : 0;
}

export function age(ms) {
  const m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The same filter as the shipped agents mod: a title is telling when it is not
// the program's own name, a path, or a user@host prompt.
export function tellingTitle(title, program) {
  const raw = (title ?? "").replace(/^[^\p{L}\p{N}~/\\]+/u, "");
  const live = clean(title);
  if (!live) return null;
  if (live === program?.name || live.toLowerCase() === program?.key) return null;
  if (/^[~/]|^[A-Za-z]:\\/.test(raw) || live.includes("@")) return null;
  return live;
}

export function modelOf(argv) {
  const a = argv ?? [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] === "--model" && a[i + 1]) return a[i + 1];
    if (a[i]?.startsWith("--model=")) return a[i].slice(8);
  }
  return null;
}

export function repoOf(cwd, home) {
  if (!cwd) return null;
  const path = cwd.replace(/\/+$/, "");
  if (!path || (home && path === home.replace(/\/+$/, ""))) return "~";
  return path.split(/[/\\]/).pop() || path;
}

// Program keys and launch commands of the agents knownAgents() lists. A terminal
// that never reported has program.agent false, so these are how it is recognized.
export function agentNamesOf(known) {
  const names = new Set();
  for (const a of known ?? []) {
    if (a?.key) names.add(a.key);
    if (a?.run?.[0]) names.add(basename(a.run[0]));
  }
  return names;
}

function looksLikeAgent(t, pane, names) {
  if (!names?.size) return false;
  const program = pane?.program ?? t.program;
  return names.has(program?.key) || names.has(basename(t.foreground?.argv?.[0]));
}

function launchPrompt(t) {
  if (!t?.parent) return null;
  const argv = t.argv ?? [];
  const last = argv.length > 1 ? argv[argv.length - 1] : null;
  if (!last || last.startsWith("-")) return null;
  return clean(last.split("\n").find((l) => clean(l)) ?? "") || null;
}

function childName(t) {
  return t.name || t.template || t.program?.name || t.address;
}

function childTone(w) {
  if (ALARM.has(w)) return "blocked";
  if (w === "working") return "working";
  if (AT_REST.has(w)) return "idle";
  return "unknown";
}

const older = (a, b) => (a.created_ms ?? 0) - (b.created_ms ?? 0) || a.address.localeCompare(b.address);

// Each live terminal's live parent, with parent cycles cut at their oldest member,
// so every terminal has exactly one chain up to a top.
function parents(live) {
  const byAddress = new Map(live.map((t) => [t.address, t]));
  const parentOf = new Map(live.map((t) => [t.address, t.parent && t.parent !== t.address && byAddress.has(t.parent) ? t.parent : null]));
  const state = new Map();
  for (const t of live) {
    const path = [];
    let a = t.address;
    while (a && !state.has(a)) {
      state.set(a, "open");
      path.push(a);
      a = parentOf.get(a);
    }
    if (a && state.get(a) === "open") {
      const cycle = path.slice(path.indexOf(a)).map((x) => byAddress.get(x));
      parentOf.set(cycle.sort(older)[0].address, null);
    }
    for (const x of path) state.set(x, "done");
  }
  return parentOf;
}

function descendants(byParent, address, depth = 0) {
  const kids = byParent.get(address) ?? [];
  return kids.flatMap((k) => [{ t: k, depth }, ...descendants(byParent, k.address, depth + 1)]);
}

// Rows a card shows. A collapsed card keeps every blocked or failed descendant (and the
// rows above it, so its indent stays true), then fills up to MAX_CHILDREN in tree order.
function visibleRows(desc, parentOf, root, expanded) {
  let rows = desc;
  if (!expanded && desc.length > MAX_CHILDREN) {
    const index = new Map(desc.map((d, i) => [d.t.address, i]));
    const keep = new Set();
    for (const d of desc) {
      if (!ALARM.has(word(d.t))) continue;
      for (let a = d.t.address; a && a !== root && index.has(a); a = parentOf.get(a)) keep.add(index.get(a));
    }
    for (let i = 0; i < desc.length && keep.size < MAX_CHILDREN; i++) keep.add(i);
    rows = desc.filter((_, i) => keep.has(i));
  }
  return rows.map((d, i) => ({
    ...d,
    last: !rows.slice(i + 1).some((r) => parentOf.get(r.t.address) === parentOf.get(d.t.address)),
  }));
}

function blockedLine(t, from) {
  const w = word(t);
  const label = w === "error" ? "Failed" : KIND[kindOf(t)] ?? "Blocked";
  return { tone: "blocked", label, from, text: msgOf(t) };
}

// Phase: the rolled-up run state the card's time counts from. The driver is the
// terminal whose status word decides it, so its own clock is the card's.
function phaseOf(root, desc, noStatus) {
  if (noStatus) return { phase: "nostatus", driver: root };
  const w = word(root);
  if (ALARM.has(w)) return { phase: "attention", driver: root };
  const alarmed = desc.find((d) => ALARM.has(word(d.t)));
  if (alarmed) return { phase: "attention", driver: alarmed.t };
  if (w === "working") return { phase: "working", driver: root };
  const busy = desc.find((d) => word(d.t) === "working");
  if (busy) return { phase: "working", driver: busy.t };
  return { phase: "rest", driver: root };
}

function laneOf(phase, rootWord, turn, reviewed) {
  if (phase === "attention" || phase === "nostatus") return "needs";
  if (AT_REST.has(rootWord) && turn > 0 && turn > reviewed) return "review";
  if (phase === "working") return "working";
  return "idle";
}

function rank(card) {
  if (card.lane === "needs") return card.phase === "nostatus" ? 1 : 0;
  if (card.lane === "review") return card.wait ? 1 : 0;
  return 0;
}

// One total order per lane: longest waiting first in Needs you and To review, newest
// first in Working and Idle. A card with no clock yet counts as starting now.
export function laneComparator(lane, now) {
  const oldestFirst = OLDEST_FIRST.has(lane);
  const at = (c) => c.since ?? now;
  return (a, b) =>
    rank(a) - rank(b) ||
    (oldestFirst ? at(a) - at(b) : at(b) - at(a)) ||
    a.created - b.created ||
    (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

export function summary(counts) {
  return [
    `${counts.needs} ${counts.needs === 1 ? "needs" : "need"} you`,
    `${counts.review} to review`,
    `${counts.working} working`,
    `${counts.idle} idle`,
  ].join(" · ");
}

// clocks: episodeKey -> status_ms from `hc get`. agents().since covers paned agents;
// a terminal with neither shows no time rather than a guessed one.
export function buildDeck({
  terminals = [],
  agents = [],
  panes = [],
  spaces = [],
  pending = {},
  clocks = {},
  expanded = new Set(),
  agentNames = new Set(),
  now = Date.now(),
  home = null,
} = {}) {
  const live = terminals.filter(isLive);
  const parentOf = parents(live);
  const byParent = new Map();
  for (const t of live) {
    const p = parentOf.get(t.address);
    if (!p) continue;
    if (!byParent.has(p)) byParent.set(p, []);
    byParent.get(p).push(t);
  }
  const agentOf = new Map(agents.map((a) => [a.address, a]));
  const paneOf = new Map(panes.filter((p) => p.terminal).map((p) => [p.terminal, p]));
  const tabOf = new Map(spaces.flatMap((s) => (s.tabs ?? []).map((tab) => [tab.id, { tab, space: s }])));

  const reporting = (t) => word(t) != null;
  const silentAgent = (t) => !reporting(t) && t.reported !== true && paneOf.has(t.address) && looksLikeAgent(t, paneOf.get(t.address), agentNames);
  const shown = new Map(live.map((t) => [t.address, reporting(t) || silentAgent(t)]));
  const underShown = (t) => {
    for (let a = parentOf.get(t.address); a; a = parentOf.get(a)) if (shown.get(a)) return true;
    return false;
  };
  const clockOf = (t) => agentOf.get(t.address)?.since ?? clocks[episodeKey(t)] ?? null;

  const cards = [];
  const clocksWanted = [];

  for (const t of live) {
    if (!shown.get(t.address) || underShown(t)) continue;
    const pane = paneOf.get(t.address) ?? null;
    const agent = agentOf.get(t.address) ?? null;
    const key = incarnation(t);
    const noStatus = !reporting(t);
    const desc = descendants(byParent, t.address);

    const labels = t.labels ?? {};
    const pend = Object.hasOwn(pending, key) ? pending[key] : null;
    const reviewed = reviewedTurn(pend ? pend.value : labels[REVIEWED]);
    const turn = Number(t.turn) || 0;
    const rootWord = word(t);
    const rolled = phaseOf(t, desc, noStatus);
    const lane = laneOf(rolled.phase, rootWord, turn, reviewed);
    const { phase, driver } = lane === "review" ? { phase: "rest", driver: t } : rolled;
    const since = clockOf(driver);
    if (since == null && word(driver)) clocksWanted.push({ key: episodeKey(driver), address: driver.address });
    const wait = clean(labels[WAIT]) || null;

    const program = t.program ?? pane?.program ?? agent?.program ?? null;
    const tabId = agent?.tab ?? pane?.tab ?? labels["herdr.tab"] ?? null;
    const place = tabId ? tabOf.get(tabId) : null;
    const title =
      clean(labels[TASK]) ||
      tellingTitle(t.title ?? pane?.title ?? agent?.title, program) ||
      (place?.tab?.named ? clean(place.tab.name) : null) ||
      clean(t.name) ||
      launchPrompt(t) ||
      program?.name ||
      t.address;

    const repo = repoOf(pane?.cwd ?? t.foreground?.cwd ?? null, home);
    const branch = pane?.branch ?? null;
    const model = modelOf(t.foreground?.argv ?? t.argv);
    const programName = program?.name ?? null;
    const who = programName ? (model ? `${programName} (${model})` : programName) : model;
    const meta = [repo, branch, who].filter(Boolean).join(" · ");

    let line = null;
    if (phase === "nostatus") {
      line = { tone: "unknown", label: "No status", text: "Not reporting yet; it may be at a startup or trust prompt" };
    } else if (phase === "attention") {
      line = driver === t ? blockedLine(t, null) : blockedLine(driver, childName(driver));
    } else if (rootWord === "working") {
      line = { tone: "working", label: null, text: msgOf(t) };
    } else if (phase === "working") {
      const n = desc.filter((d) => word(d.t) === "working").length;
      line = { tone: "working", label: null, text: msgOf(t) ?? `${n} sub-agent${n === 1 ? "" : "s"} working` };
    } else if (wait) {
      line = { tone: "wait", label: "Waiting on", text: wait };
    } else if (msgOf(t)) {
      line = { tone: lane === "review" ? "done" : "idle", label: null, text: msgOf(t) };
    }
    if (line && !line.label && !line.text) line = null;

    const open = expanded.has(key);
    const rows = visibleRows(desc, parentOf, t.address, open);
    const children = rows.map((d) => ({
      address: d.t.address,
      name: childName(d.t),
      tone: childTone(word(d.t)),
      text: msgOf(d.t),
      depth: d.depth,
      last: d.last,
      pane: paneOf.get(d.t.address)?.pane ?? null,
    }));

    let review = null;
    if (lane === "review") review = { action: "review", value: String(turn) };
    else if (lane === "idle" && turn > 0 && reviewed >= turn && AT_REST.has(rootWord)) review = { action: "unreview", value: "" };

    cards.push({
      key,
      address: t.address,
      created: Number(t.created_ms) || 0,
      lane,
      phase,
      title,
      meta,
      program,
      line,
      children,
      more: desc.length - children.length,
      expandable: desc.length > MAX_CHILDREN,
      expanded: open,
      since,
      age: since == null ? null : age(now - since),
      turn,
      reviewed,
      wait,
      pending: Boolean(pend),
      fresh: agent?.status === "done",
      focused: Boolean(agent?.focused),
      muted: phase === "nostatus" || lane === "idle",
      space: agent?.space_name ?? place?.space?.name ?? labels.where ?? null,
      pane: pane?.pane ?? agent?.pane ?? null,
      review,
    });
  }

  const lanes = LANES.map((l) => ({ ...l, cards: cards.filter((c) => c.lane === l.id).sort(laneComparator(l.id, now)) }));
  const counts = Object.fromEntries(lanes.map((l) => [l.id, l.cards.length]));
  return {
    lanes,
    counts,
    summary: summary(counts),
    order: lanes.flatMap((l) => l.cards.map((c) => c.key)),
    clocksWanted,
  };
}

// The core's answer to `hc get <address> --json`, filed under the episode it describes.
// It is filed under the address asked for, so a remote `vps/t7` keeps its prefix.
export function clockFromGet(address, record) {
  if (!record || !Number.isFinite(record.status_ms) || !word(record)) return null;
  return { key: episodeKey({ ...record, address }), ms: record.status_ms };
}

// Keeps only the episodes live terminals are in now. A word that returns within the
// same turn (idle, blocked, idle) is then fetched again instead of reusing the old time.
export function keepCurrent(map, terminals) {
  if (!terminals.length) return map;
  const now = new Set(terminals.filter(isLive).map(episodeKey));
  const kept = Object.fromEntries(Object.entries(map).filter(([k]) => now.has(k)));
  return Object.keys(kept).length === Object.keys(map).length ? map : kept;
}

export function jumpOf(target) {
  return target.pane
    ? { name: "pane.focus", args: { pane: target.pane } }
    : { name: "terminal.peek", args: { terminal: target.address } };
}

// A review write owns its pending entry by token. Only one write per terminal is in
// flight; the entry stays until core echoes the label, or the write fails, or it
// finished and still did not echo within `timeout`.
export function startReview(pending, card, token, now) {
  if (!card.review || Object.hasOwn(pending, card.key)) return null;
  return { ...pending, [card.key]: { address: card.address, value: card.review.value, at: now, token, done: false } };
}

export function finishReview(pending, key, token, ok, now) {
  const p = pending[key];
  if (!p || p.token !== token) return { pending, failed: null };
  if (ok) return { pending: { ...pending, [key]: { ...p, done: true, at: now } }, failed: null };
  const { [key]: _, ...rest } = pending;
  return { pending: rest, failed: p };
}

export function settlePending(pending, terminals, now, timeout = 5000) {
  const byKey = new Map(terminals.filter(isLive).map((t) => [incarnation(t), t]));
  const next = {};
  const failed = [];
  let changed = false;
  for (const [key, p] of Object.entries(pending)) {
    const t = byKey.get(key);
    if (!t) {
      if (terminals.length) changed = true;
      else next[key] = p;
      continue;
    }
    if ((t.labels?.[REVIEWED] ?? "") === p.value) {
      changed = true;
      continue;
    }
    if (p.done && now - p.at > timeout) {
      failed.push(p);
      changed = true;
      continue;
    }
    next[key] = p;
  }
  return { pending: changed ? next : pending, failed, changed };
}

// Keyboard movement over the shown cards, by card key. `columns` is false for the
// stacked narrow shape, where every arrow walks one flat list.
export function move(lanes, selected, key, columns) {
  const shown = lanes.filter((l) => l.cards.length);
  if (!shown.length) return null;
  const flat = shown.flatMap((l) => l.cards.map((c) => c.key));
  const li = shown.findIndex((l) => l.cards.some((c) => c.key === selected));
  if (li < 0) return flat[0];
  const ci = shown[li].cards.findIndex((c) => c.key === selected);
  const up = key === "up" || key === "k";
  const down = key === "down" || key === "j";
  const left = key === "left" || key === "h";
  const right = key === "right" || key === "l";
  if (!columns && (up || left || down || right)) {
    const i = flat.indexOf(selected);
    return flat[Math.max(0, Math.min(flat.length - 1, i + (up || left ? -1 : 1)))];
  }
  if (up) return shown[li].cards[Math.max(0, ci - 1)].key;
  if (down) return shown[li].cards[Math.min(shown[li].cards.length - 1, ci + 1)].key;
  if (left || right) {
    const lane = shown[Math.max(0, Math.min(shown.length - 1, li + (left ? -1 : 1)))];
    return lane.cards[Math.min(ci, lane.cards.length - 1)].key;
  }
  return selected;
}
