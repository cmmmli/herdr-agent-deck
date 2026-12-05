// Agent Deck: every root agent as a card in Needs you / To review / Working / Idle.
// A popup on a key (props().overlay) or a wide board in a tab; width picks columns or one list.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import {
  terminals,
  agents,
  panes,
  spaces,
  theme,
  settings,
  run,
  hc,
  home,
  props,
  closeOverlay,
  notify,
  nextCommand,
  knownAgents,
  checking,
  window as appWindow,
} from "herdr";
import {
  buildDeck,
  settlePending,
  startReview,
  finishReview,
  clockFromGet,
  keepCurrent,
  agentNamesOf,
  incarnation,
  move,
  jumpOf,
  age,
  LANES,
  REVIEWED,
} from "./model.js";

const WIDE = 900;
const ICON = "mods/agent-deck/icons";
const RETRY = 30000;

const shown = () => appWindow()?.visible !== false;

function programIcon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

// A popup is as tall as its content, so the body is capped from the window's height
// (header and footer take 80px) and scrolls past that.
function bodyCap() {
  let h = 700;
  try {
    h = globalThis.window.viewport_size().height;
  } catch {}
  return Math.max(240, Math.floor((h / (settings()?.zoom || 1)) * 0.8) - 82);
}

// Every row of a card has a fixed height, so a popup can size its body exactly.
const ROW = { title: 22, meta: 16, line: 20, kid: 20, more: 18, head: 36, empty: 40 };
const GAP = 8;

function cardHeight(c) {
  const quiet = c.lane === "idle";
  const rows = [ROW.title];
  if (c.meta) rows.push(ROW.meta);
  if (c.line) rows.push(ROW.line);
  if (c.children.length) rows.push(2 + c.children.length * ROW.kid + (c.expandable ? ROW.more : 0));
  return rows.reduce((a, b) => a + b, 0) + (quiet ? 2 : 4) * (rows.length - 1) + (quiet ? 16 : 20) + 2;
}

function stackHeight(cards) {
  return cards.length ? cards.reduce((a, c) => a + cardHeight(c), 0) + GAP * (cards.length - 1) : ROW.empty;
}

const spinner = (size, color) => svg(`${ICON}/spinner.svg`).size(size).flex_none().text_color(color).spin(900);

export default class Deck extends View {
  init(_props, cx) {
    this.pending = {};
    this.clocks = {};
    this.tried = {};
    this.wanted = [];
    this.op = 0;
    this.agentNames = new Set();
    this.namesAt = -Infinity;
    this.expanded = new Set();
    this.selected = null;
    this.hovered = null;
    this.width = null;
    this.idleOpen = false;
    this.where = new Map();
    this.handle = cx.focus_handle();
    this.scroll = Object.fromEntries([...LANES.map((l) => l.id), "list"].map((id) => [id, ScrollHandle.new()]));
    if (checking()) return;
    this.handle.focus();
    cx.timer.after(400, () => this.handle.focus());
    cx.timer.every(1000, (cx) => this.tick(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        this.command(await nextCommand(), cx);
        cx.notify();
      }
    });
  }

  overlay() {
    return props()?.overlay ?? null;
  }

  // Runs while hidden too (the app keeps a copy's timers going), so everything that
  // only feeds the picture waits for the window to be presented.
  tick(cx) {
    const all = terminals();
    let dirty = false;
    if (Object.keys(this.pending).length) {
      const r = settlePending(this.pending, all, Date.now());
      if (r.changed) {
        this.pending = r.pending;
        for (const p of r.failed) notify({ title: "Review not saved", body: `${p.address}: the ${REVIEWED} label did not come back from herdr-core.`, level: "error" });
        dirty = true;
      }
    }
    this.clocks = keepCurrent(this.clocks, all);
    this.tried = keepCurrent(this.tried, all);
    if (!shown()) return;
    this.fetchNames(cx);
    this.fetchClocks(cx);
    const now = Date.now();
    const cards = this.deck?.lanes.flatMap((l) => l.cards) ?? [];
    if (dirty || cards.some((c) => c.since != null && age(now - c.since) !== c.age)) cx.notify();
  }

  // Program keys of the agents Herdr knows, for spotting one that has not reported yet.
  fetchNames(cx) {
    if (this.agentNames.size || Date.now() - this.namesAt < 60000) return;
    this.namesAt = Date.now();
    cx.spawn(async (cx) => {
      try {
        this.agentNames = agentNamesOf(await knownAgents());
      } catch {
        return;
      }
      if (this.agentNames.size && shown()) cx.notify();
    });
  }

  // status_ms of each episode a card shows that agents().since does not cover.
  fetchClocks(cx) {
    const now = Date.now();
    const due = this.wanted.filter((w) => !(now - (this.tried[w.key] ?? -Infinity) < RETRY));
    if (!due.length) return;
    this.tried = { ...this.tried, ...Object.fromEntries(due.map((w) => [w.key, now])) };
    cx.spawn(async (cx) => {
      let got = false;
      for (const w of due) {
        try {
          const r = await hc(["get", w.address, "--json"]);
          const clock = r.code === 0 ? clockFromGet(w.address, JSON.parse(r.stdout)) : null;
          if (!clock) continue;
          this.clocks = { ...this.clocks, [clock.key]: clock.ms };
          got = true;
        } catch {}
      }
      if (got && shown()) cx.notify();
    });
  }

  close() {
    const id = this.overlay();
    if (id) closeOverlay(id);
  }

  jump(target) {
    const j = jumpOf(target);
    this.close();
    run(j.name, j.args);
  }

  peek(address) {
    this.close();
    run("terminal.peek", { terminal: address });
  }

  // Each write owns its pending entry by token, so a late failure of an older write
  // never clears a newer one; the write is skipped if the address became another terminal.
  review(cards, cx) {
    const now = Date.now();
    const ops = [];
    for (const c of cards) {
      const next = startReview(this.pending, c, ++this.op, now);
      if (!next) continue;
      this.pending = next;
      ops.push({ key: c.key, address: c.address, value: c.review.value, token: this.op });
    }
    if (!ops.length) return;
    if (ops.some((o) => o.key === this.selected)) this.selected = this.after(this.selected);
    this.hovered = null;
    this.reveal(this.selected);
    cx.notify();
    cx.spawn(async (cx) => {
      for (const o of ops) {
        let ok = false;
        if (terminals().some((t) => t.state === "live" && incarnation(t) === o.key)) {
          try {
            ok = (await hc(["label", o.address, `${REVIEWED}=${o.value}`])).code === 0;
          } catch {}
        }
        const r = finishReview(this.pending, o.key, o.token, ok, Date.now());
        this.pending = r.pending;
        if (r.failed) notify({ title: "Review not saved", body: `hc label ${o.address} failed.`, level: "error" });
      }
      if (shown()) cx.notify();
    });
  }

  // The card that takes the selection when this one leaves its lane: the next one down, else the one above.
  after(key) {
    const lane = this.deck?.lanes.find((l) => l.cards.some((c) => c.key === key));
    if (!lane) return key;
    const i = lane.cards.findIndex((c) => c.key === key);
    return (lane.cards[i + 1] ?? lane.cards[i - 1])?.key ?? key;
  }

  cards() {
    return this.deck?.lanes.flatMap((l) => l.cards) ?? [];
  }

  reveal(key) {
    const w = this.where.get(key);
    if (w) w.handle.scroll_to_item(w.index);
  }

  toggle(c) {
    if (this.expanded.has(c.key)) this.expanded.delete(c.key);
    else this.expanded.add(c.key);
  }

  // keys.json can send "agent-deck.<command>" to a shown copy: focus, move:<up|down|left|right>,
  // and jump, review, peek, expand, each optionally ":<address>" to act on that card instead of the selected one.
  command(c, cx) {
    const [name, address] = String(c).split(":");
    if (name === "focus") return this.handle.focus();
    if (name === "move") {
      this.selected = move(this.shownLanes(), this.selected, address, this.wide());
      return this.reveal(this.selected);
    }
    const card = this.cards().find((k) => (address ? k.address === address : k.key === this.selected));
    if (!card) return;
    if (name === "jump") this.jump(card);
    else if (name === "review") this.review([card], cx);
    else if (name === "peek") this.peek(card.address);
    else if (name === "expand" && card.expandable) this.toggle(card);
  }

  onKey(e, cx) {
    const m = e.modifiers ?? {};
    if (m.platform || m.control || m.alt) return;
    const k = e.key;
    if (k === "escape") {
      if (!this.overlay()) return;
      this.close();
    } else if (["up", "down", "left", "right", "h", "j", "k", "l"].includes(k)) {
      this.command(`move:${k}`, cx);
    } else if (k === "enter") {
      this.command("jump", cx);
    } else if (k === "r") {
      this.command("review", cx);
    } else if (k === "p") {
      this.command("peek", cx);
    } else if (k === "e") {
      this.command("expand", cx);
    } else return;
    cx.stop_propagation();
    cx.notify();
  }

  wide() {
    return (this.width ?? WIDE) >= WIDE;
  }

  shownLanes() {
    const lanes = this.deck?.lanes ?? [];
    if (this.wide() || this.idleOpen) return lanes;
    return lanes.map((l) => (l.id === "idle" ? { ...l, cards: [] } : l));
  }

  render() {
    const t = theme();
    this.deck = buildDeck({
      terminals: terminals(),
      agents: agents(),
      panes: panes(),
      spaces: spaces(),
      pending: this.pending,
      clocks: this.clocks,
      expanded: this.expanded,
      agentNames: this.agentNames,
      now: Date.now(),
      home: home(),
    });
    this.wanted = this.deck.clocksWanted;
    const order = this.shownLanes().flatMap((l) => l.cards.map((c) => c.key));
    if (!order.includes(this.selected)) this.selected = order[0] ?? null;
    for (const k of this.expanded) if (!this.deck.order.includes(k)) this.expanded.delete(k);
    this.where = new Map();

    const wide = this.wide();
    const popup = Boolean(this.overlay());
    return v_flex()
      .id("deck")
      .track_focus(this.handle)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .on_mouse_down("left", () => this.handle.focus())
      .on_size_change((size, cx) => {
        if (Math.round(size.width) === Math.round(this.width ?? -1)) return;
        this.width = size.width;
        cx.notify();
      })
      .w_full()
      .when(!popup, (el) => el.h_full())
      .min_h(0)
      .bg(popup ? t.popover : t.surface)
      .text_size(13)
      .text_color(t.foreground)
      .child(this.header(t, popup))
      .child(this.content(t, popup, wide))
      .child(this.footer(t, popup));
  }

  header(t, popup) {
    const c = this.deck.counts;
    const part = (n, label, tone, strong) =>
      div().flex_none().text_color(n ? t[tone] : t.dim).when(n > 0 && strong, (el) => el.font_semibold()).child(`${n} ${label}`);
    const dot = () => div().flex_none().text_color(t.dim).child("·");
    return h_flex()
      .flex_none()
      .h(46)
      .px(18)
      .gap(14)
      .items_center()
      .border_b(1)
      .border_color(t.border)
      .child(div().flex_none().text_size(14).font_semibold().child("Agent Deck"))
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(7)
          .items_center()
          .text_size(12)
          .child(part(c.needs, c.needs === 1 ? "needs you" : "need you", "blocked", true))
          .child(dot())
          .child(part(c.review, "to review", "done", true))
          .child(dot())
          .child(part(c.working, "working", "working", false))
          .child(dot())
          .child(div().flex_none().text_color(t.dim).child(`${c.idle} idle`)),
      )
      .when(popup, (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child("esc")));
  }

  footer(t, popup) {
    const open = this.cards().find((c) => c.key === this.selected && c.expandable);
    const hint = (key, label) =>
      h_flex()
        .flex_none()
        .gap(5)
        .items_center()
        .child(div().px(5).h(17).rounded(4).border_1().border_color(t.border).text_size(10.5).text_color(t.muted).flex().items_center().child(key))
        .child(div().text_color(t.dim).child(label));
    return h_flex()
      .flex_none()
      .h(34)
      .px(18)
      .gap(16)
      .items_center()
      .border_t(1)
      .border_color(t.border)
      .text_size(11)
      .child(hint("↑↓←→", "move"))
      .child(hint("↵", "jump"))
      .child(hint("r", "review"))
      .child(hint("p", "peek"))
      .when(Boolean(open), (el) => el.child(hint("e", open?.expanded ? "fewer" : "all sub-agents")))
      .when(popup, (el) => el.child(hint("esc", "close")));
  }

  content(t, popup, wide) {
    const lanes = this.deck.lanes;
    if (!lanes.some((l) => l.cards.length)) return this.body(popup, this.nothing(t), 200);
    if (wide) return this.body(popup, this.board(t), 24 + Math.max(...lanes.map((l) => ROW.head + GAP + stackHeight(l.cards))));
    const shown = lanes.map((l) => ROW.head + (l.id === "idle" && !this.idleOpen ? 0 : stackHeight(l.cards) + GAP));
    return this.body(popup, this.list(t), 10 + shown.reduce((a, b) => a + b, 0));
  }

  body(popup, el, natural) {
    return popup ? el.h(Math.min(bodyCap(), Math.max(200, natural))) : el.flex_1().min_h(0);
  }

  nothing(t) {
    return v_flex()
      .items_center()
      .justify_center()
      .gap(6)
      .child(div().text_size(14).text_color(t.muted).child("No agents running"))
      .child(div().text_size(12).text_color(t.dim).child("Agents show up here once they report a status."));
  }

  board(t) {
    return h_flex()
      .id("board")
      .p(12)
      .gap(10)
      .items_stretch()
      .children(this.deck.lanes.map((lane) => this.column(t, lane)));
  }

  column(t, lane) {
    const n = lane.cards.length;
    const alarm = lane.id === "needs" && n > 0;
    const handle = this.scroll[lane.id];
    lane.cards.forEach((c, index) => this.where.set(c.key, { handle, index }));
    return v_flex()
      .id(`lane-${lane.id}`)
      .flex_1()
      .min_w(0)
      .rounded(10)
      .when(alarm, (el) => el.bg(t.blocked + "12").border_1().border_color(t.blocked + "55"))
      .when(!alarm, (el) => el.bg(t.canvas))
      .child(this.laneHeader(t, lane, false))
      .child(
        v_flex()
          .id(`cards-${lane.id}`)
          .flex_1()
          .min_h(0)
          .px(8)
          .pb(8)
          .gap(GAP)
          .overflow_y_scrollbar()
          .track_scroll(handle)
          .when(n === 0, (el) => el.child(this.empty(t, lane)))
          .children(lane.cards.map((c) => this.card(t, c))),
      );
  }

  laneHeader(t, lane, foldable) {
    const n = lane.cards.length;
    const alarm = lane.id === "needs" && n > 0;
    const open = lane.id !== "idle" || this.idleOpen;
    const reviewable = lane.id === "review" ? lane.cards.filter((c) => c.review && !c.pending) : [];
    return h_flex()
      .id(`head-${lane.id}`)
      .flex_none()
      .h(ROW.head)
      .px(12)
      .gap(7)
      .items_center()
      .text_size(11.5)
      .when(foldable && lane.id === "idle", (el) =>
        el.cursor_pointer().on_click((_e, cx) => {
          this.idleOpen = !this.idleOpen;
          cx.notify();
        }),
      )
      .when(alarm, (el) => el.child(div().size(7).flex_none().rounded_full().bg(t.blocked)))
      .child(div().flex_none().font_semibold().text_color(alarm ? t.blocked : n ? t.muted : t.dim).child(lane.title))
      .child(div().flex_none().text_color(alarm ? t.blocked : t.dim).child(String(n)))
      .child(div().flex_1())
      .when(reviewable.length > 1, (el) =>
        el.child(
          h_flex()
            .id("review-all")
            .flex_none()
            .h(20)
            .px(7)
            .gap(4)
            .rounded(5)
            .items_center()
            .text_size(11)
            .text_color(t.muted)
            .cursor_pointer()
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => {
              cx.stop_propagation();
              this.review(reviewable, cx);
            })
            .child(svg(`${ICON}/check.svg`).size(11).flex_none())
            .child("Mark all reviewed"),
        ),
      )
      .when(foldable && lane.id === "idle", (el) => el.child(svg(`${ICON}/${open ? "chevron-down" : "chevron"}.svg`).size(12).flex_none().text_color(t.dim)));
  }

  empty(t, lane) {
    const calm = lane.id === "needs" || lane.id === "review";
    return h_flex()
      .flex_none()
      .h(ROW.empty)
      .px(4)
      .gap(7)
      .items_center()
      .text_size(12)
      .text_color(t.dim)
      .when(calm, (el) => el.child(svg(`${ICON}/check.svg`).size(12).flex_none().text_color(t.dim)))
      .child(lane.empty);
  }

  // One flat scroll list, so every card is a direct child that scroll_to_item can reveal.
  list(t) {
    const handle = this.scroll.list;
    const rows = [];
    for (const lane of this.deck.lanes) {
      rows.push(this.laneHeader(t, lane, true));
      if (lane.id === "idle" && !this.idleOpen) continue;
      if (!lane.cards.length) rows.push(v_flex().flex_none().px(10).pb(GAP).child(this.empty(t, lane)));
      for (const c of lane.cards) {
        this.where.set(c.key, { handle, index: rows.length });
        rows.push(v_flex().flex_none().px(10).pb(GAP).child(this.card(t, c)));
      }
    }
    return v_flex().id("list").pb(10).overflow_y_scrollbar().track_scroll(handle).children(rows);
  }

  card(t, c) {
    const selected = c.key === this.selected;
    const hovered = c.key === this.hovered;
    const alarm = c.lane === "needs" && c.phase !== "nostatus";
    const quiet = c.lane === "idle";
    const border = selected ? t.accent : alarm ? t.blocked + "80" : t.border;
    return v_flex()
      .id(`card-${c.key}`)
      .flex_none()
      .w_full()
      .min_w(0)
      .px(11)
      .py(quiet ? 8 : 10)
      .gap(quiet ? 2 : 4)
      .rounded(8)
      .bg(alarm ? t.blocked + "14" : t.background)
      .border_1()
      .border_color(border)
      .when(c.muted && !selected && !hovered, (el) => el.opacity(0.72))
      .cursor_pointer()
      .hover((s) => s.border_color(selected ? t.accent : alarm ? t.blocked : t.input))
      .on_hover((on, cx) => {
        if (on) this.hovered = c.key;
        else if (this.hovered === c.key) this.hovered = null;
        cx.notify();
      })
      .on_click((_e, cx) => {
        this.selected = c.key;
        this.jump(c);
        cx.notify();
      })
      .child(this.titleRow(t, c, selected || hovered, quiet))
      .when(Boolean(c.meta), (el) => el.child(div().h(ROW.meta).pl(24).min_w(0).truncate().text_size(11.5).text_color(t.dim).child(c.meta)))
      .when(Boolean(c.line), (el) => el.child(this.statusLine(t, c)))
      .when(c.children.length > 0, (el) => el.child(this.childRows(t, c)));
  }

  titleRow(t, c, active, quiet) {
    const pic = programIcon(c.program, 16, t.foreground);
    return h_flex()
      .w_full()
      .min_w(0)
      .h(ROW.title)
      .gap(8)
      .items_center()
      .child(div().w(16).flex_none().flex().items_center().justify_center().when(Boolean(pic), (el) => el.child(pic)))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(13)
          .font_medium()
          .text_color(quiet ? t.muted : t.foreground)
          .child(c.title),
      )
      .when(c.fresh, (el) => el.child(div().size(6).flex_none().rounded_full().bg(t.done)))
      .when(active, (el) => el.children(this.actions(t, c)))
      .when(Boolean(c.age), (el) => el.child(div().flex_none().text_size(11).text_color(t.dim).child(c.age)));
  }

  actions(t, c) {
    const button = (id, icon, label, tone, onClick) =>
      h_flex()
        .id(`${id}-${c.key}`)
        .flex_none()
        .h(22)
        .px(7)
        .gap(4)
        .rounded(5)
        .items_center()
        .text_size(11)
        .text_color(tone ?? t.muted)
        .when(Boolean(tone), (el) => el.bg(tone + "22"))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          onClick(cx);
        })
        .child(svg(`${ICON}/${icon}.svg`).size(12).flex_none())
        .when(Boolean(label), (el) => el.child(label));
    const out = [];
    if (c.review?.action === "review") out.push(button("review", "check", c.pending ? "Saving…" : "Review", t.done, (cx) => this.review([c], cx)));
    if (c.review?.action === "unreview") out.push(button("unreview", "undo", c.pending ? "Saving…" : "Unreview", null, (cx) => this.review([c], cx)));
    out.push(button("peek", "peek", null, null, () => this.peek(c.address)).tooltip("Peek (p)"));
    return out;
  }

  statusLine(t, c) {
    const l = c.line;
    const color = l.tone === "blocked" ? t.blocked : l.tone === "unknown" ? t.unknown ?? t.dim : l.tone === "working" ? t.working : t.dim;
    const pill = l.label && (l.tone === "blocked" || l.tone === "unknown");
    return h_flex()
      .pl(24)
      .w_full()
      .min_w(0)
      .h(ROW.line)
      .gap(6)
      .items_center()
      .text_size(12)
      .when(l.tone === "working", (el) => el.child(spinner(11, t.working)))
      .when(Boolean(l.label) && pill, (el) =>
        el.child(div().flex_none().px(6).h(18).rounded(5).bg(color + "26").text_size(11).font_semibold().text_color(color).flex().items_center().child(l.label)),
      )
      .when(Boolean(l.label) && !pill, (el) => el.child(div().flex_none().text_color(t.dim).child(`${l.label}:`)))
      .when(Boolean(l.from), (el) => el.child(div().flex_none().font_medium().text_color(t.foreground).child(l.from)))
      .when(Boolean(l.text), (el) => el.child(div().flex_1().min_w(0).truncate().text_color(l.tone === "blocked" ? t.foreground : t.muted).child(l.text)));
  }

  childRows(t, c) {
    const glyph = (tone) => {
      if (tone === "working") return spinner(10, t.working);
      if (tone === "blocked") return div().w(10).flex_none().text_size(11).font_bold().text_color(t.blocked).child("!");
      if (tone === "idle") return div().size(7).mx(1.5).flex_none().rounded_full().border(1.5).border_color(t.idle ?? t.dim);
      return div().w(10).flex_none().text_color(t.dim).child("·");
    };
    const rows = c.children.map((k) =>
      h_flex()
        .id(`kid-${k.address}`)
        .w_full()
        .min_w(0)
        .h(ROW.kid)
        .pl(24 + k.depth * 12)
        .pr(2)
        .gap(6)
        .items_center()
        .rounded(4)
        .text_size(11.5)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.jump(k);
        })
        .child(div().flex_none().text_color(t.input).child(k.last ? "└" : "├"))
        .child(glyph(k.tone))
        .child(div().flex_none().max_w(140).truncate().text_color(k.tone === "blocked" ? t.blocked : t.muted).child(k.name))
        .when(Boolean(k.text), (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(k.text))),
    );
    return v_flex()
      .w_full()
      .min_w(0)
      .pt(2)
      .children(rows)
      .when(c.expandable, (el) => el.child(this.moreRow(t, c)));
  }

  moreRow(t, c) {
    return h_flex()
      .id(`more-${c.key}`)
      .h(ROW.more)
      .pl(24)
      .gap(5)
      .items_center()
      .rounded(4)
      .text_size(11)
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.toggle(c);
        cx.notify();
      })
      .child(svg(`${ICON}/${c.expanded ? "chevron-down" : "chevron"}.svg`).size(10).flex_none())
      .child(c.expanded ? "Show fewer" : `${c.more} more`);
  }
}
