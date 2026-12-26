import assert from "node:assert/strict";
import test from "node:test";

import type { DocEvent, DocState } from "../src/modules/work/report/save.ts";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { bodyStart, emptyDoc, layoutText, onlyTyped, rebase, reduceDoc, revisionNumber } = await import("../src/modules/work/report/save.ts");
const { displayMarkdown, markerOf } = await import("../src/modules/work/report/display.ts");

const rev = (n: number) => `workspaces/w/artifacts/a/revisions/${n}`;
const HEADER = "---\nreport: 1\ntype: course\ntitle: A\n---\n";
const BODY = "\n# Mở đầu\n\nĐoạn một.\n\nĐoạn hai.\n";
const TEXT = HEADER + BODY;
const run = (state: DocState, ...events: DocEvent[]) => events.reduce(reduceDoc, state);
const loaded = (text = TEXT, n = 1) => run(emptyDoc, { type: "server", revision: rev(n), text });
/** Opens the editor on a block of the body and returns the state. */
const editing = (state: DocState, block: string) => {
  const at = state.text.slice(bodyStart(state.text)).indexOf(block);
  return run(state, { type: "open", at, length: block.length });
};

test("a revision read from the server is shown when nothing is unsaved", () => {
  const s = loaded();
  assert.deepEqual({ text: s.text, base: s.base, revision: s.revision, status: s.status }, { text: TEXT, base: TEXT, revision: rev(1), status: "saved" });
  const next = run(s, { type: "server", revision: rev(2), text: TEXT.replace("Đoạn một.", "Trợ lý viết lại.") });
  assert.equal(next.text.includes("Trợ lý viết lại."), true);
  assert.equal(next.status, "saved");
  assert.equal(revisionNumber(next.revision), 2);
});

test("what is typed while a commit is in flight is neither lost nor overwritten by the read of that commit", () => {
  let s = editing(loaded(), "Đoạn một.");
  s = run(s, { type: "type", draft: "Đoạn một, sửa." });
  assert.equal(s.status, "waiting");
  s = run(s, { type: "send" });
  const sent = s.sending;
  assert.equal(s.status, "saving");
  // The person keeps typing before the server answers.
  s = run(s, { type: "type", draft: "Đoạn một, sửa thêm nữa." });
  s = run(s, { type: "sent", revision: rev(2) });
  assert.equal(s.base, sent);
  assert.equal(s.status, "waiting", "the later typing still waits for its own commit");
  assert.equal(s.text.includes("sửa thêm nữa."), true);
  // The page now reads revision 2 back (the text that was sent): it must not replace what is on screen.
  s = run(s, { type: "server", revision: rev(2), text: sent! });
  assert.equal(s.text.includes("sửa thêm nữa."), true);
  assert.equal(s.theirs, null);
  assert.deepEqual(s.session, { at: BODY.indexOf("Đoạn một."), length: "Đoạn một, sửa thêm nữa.".length }, "the editor stays open on its text");
  // An older read arriving late is ignored too.
  assert.equal(run(s, { type: "server", revision: rev(1), text: TEXT }), s);
  s = run(s, { type: "send" }, { type: "sent", revision: rev(3) });
  assert.equal(s.status, "saved");
  assert.equal(s.text, s.base);
});

test("a panel change keeps the open editor and its text", () => {
  let s = editing(loaded(), "Đoạn hai.");
  s = run(s, { type: "type", draft: "Đoạn hai đang gõ" });
  // The cover panel rewrites the header: the body, and so the editor's span, does not move.
  const withCover = s.text.replace("title: A\n", "title: Báo cáo cuối kỳ\nsupervisor: TS. Lê Văn Bình\n");
  s = run(s, { type: "edit", text: withCover });
  assert.notEqual(s.session, null);
  s = run(s, { type: "type", draft: "Đoạn hai đang gõ tiếp." });
  assert.equal(s.text, HEADER.replace("title: A\n", "title: Báo cáo cuối kỳ\nsupervisor: TS. Lê Văn Bình\n") + BODY.replace("Đoạn hai.", "Đoạn hai đang gõ tiếp."));
  // A change of the body (a block moved, a heading renamed) closes the editor; its text is already in the report.
  s = run(s, { type: "edit", text: s.text.replace("# Mở đầu", "# Giới thiệu") });
  assert.equal(s.session, null);
  assert.equal(s.text.includes("Đoạn hai đang gõ tiếp."), true);
  assert.equal(run(s, { type: "type", draft: "x" }), s, "typing without an open editor changes nothing");
});

test("a newer revision never replaces unsaved typing: it waits, and a reload re-applies what was typed", () => {
  let s = editing(loaded(), "Đoạn hai.");
  s = run(s, { type: "type", draft: "Đoạn hai của tôi." });
  // The assistant (or another device) changed the first paragraph meanwhile.
  const theirs = TEXT.replace("Đoạn một.", "Đoạn một do trợ lý viết lại.");
  s = run(s, { type: "server", revision: rev(2), text: theirs });
  assert.equal(s.status, "conflict");
  assert.equal(s.text.includes("Đoạn hai của tôi."), true, "what is on screen is still what the person typed");
  assert.equal(run(s, { type: "send" }), s, "nothing is committed over a newer revision");
  s = run(s, { type: "reload" });
  assert.equal(s.text, theirs.replace("Đoạn hai.", "Đoạn hai của tôi."));
  assert.equal(s.base, theirs);
  assert.equal(s.revision, rev(2));
  assert.equal(s.status, "waiting", "the re-applied typing is saved next");
  assert.equal(s.kept, null);
  assert.equal(s.session, null);
});

test("typing that touches the lines the server changed is kept for the person to place", () => {
  let s = editing(loaded(), "Đoạn một.");
  s = run(s, { type: "type", draft: "Đoạn một của tôi." });
  const theirs = TEXT.replace("Đoạn một.", "Đoạn một của trợ lý.");
  s = run(s, { type: "server", revision: rev(2), text: theirs }, { type: "reload" });
  assert.equal(s.text, theirs);
  assert.equal(s.kept, "Đoạn một của tôi.");
  assert.equal(s.status, "saved");
  assert.equal(run(s, { type: "dismissKept" }).kept, null);
});

test("a refused or failed commit keeps the text and says so", () => {
  let s = run(loaded(), { type: "edit", text: TEXT.replace("Đoạn một.", "Đoạn một mới.") }, { type: "send" }, { type: "failed", message: "Network unreachable" });
  assert.deepEqual({ status: s.status, error: s.error, sending: s.sending }, { status: "failed", error: "Network unreachable", sending: null });
  assert.equal(s.text.includes("Đoạn một mới."), true);
  s = run(s, { type: "edit", text: s.text.replace("mới.", "mới hơn.") });
  assert.equal(s.status, "waiting", "the next edit tries again");
  assert.equal(s.error, null);

  // 409: the report moved on. Nothing is sent again until the newer revision is read and the person reloads.
  s = run(s, { type: "send" }, { type: "conflict" });
  assert.equal(s.status, "conflict");
  assert.equal(run(s, { type: "reload" }), s, "the newer revision is not read yet");
  const theirs = TEXT.replace("Đoạn hai.", "Đoạn hai khác.");
  s = run(s, { type: "server", revision: rev(4), text: theirs }, { type: "reload" });
  assert.equal(s.text, theirs.replace("Đoạn một.", "Đoạn một mới hơn."));
  assert.equal(s.status, "waiting");
});

test("a read that arrives during a send is dropped once our own revision is the newer one", () => {
  let s = run(loaded(), { type: "edit", text: TEXT.replace("Đoạn một.", "X.") }, { type: "send" });
  s = run(s, { type: "server", revision: rev(2), text: TEXT.replace("Đoạn hai.", "Y.") });
  assert.equal(s.theirs?.revision, rev(2));
  s = run(s, { type: "sent", revision: rev(3) });
  assert.equal(s.theirs, null);
  assert.equal(s.status, "saved");
  // Had the server kept theirs as the newer one, it stays a conflict.
  let t = run(loaded(), { type: "edit", text: TEXT.replace("Đoạn một.", "X.") }, { type: "send" }, { type: "server", revision: rev(5), text: TEXT });
  t = run(t, { type: "sent", revision: rev(4) }, { type: "edit", text: TEXT.replace("Đoạn một.", "X!") });
  assert.equal(t.status, "conflict");
});

test("rebase keeps both changes when they touch different lines", () => {
  const base = "a\nb\nc\nd\n";
  assert.deepEqual(rebase(base, "a\nB\nc\nd\n", "a\nb\nc\nD\n"), { text: "a\nB\nc\nD\n", kept: null });
  assert.deepEqual(rebase(base, "a\nb\nc\nD\n", "a\nB\nB2\nc\nd\n"), { text: "a\nB\nB2\nc\nD\n", kept: null }, "mine after theirs: shifted by their added line");
  assert.deepEqual(rebase(base, "a\nb\nc\nd\ne\n", "a\nc\nd\n"), { text: "a\nc\nd\ne\n", kept: null });
  assert.deepEqual(rebase(base, base, "x\n"), { text: "x\n", kept: null });
  assert.deepEqual(rebase(base, "x\n", base), { text: "x\n", kept: null });
  assert.deepEqual(rebase(base, "a\nB\nc\nd\n", "a\nB\nc\nd\n"), { text: "a\nB\nc\nd\n", kept: null }, "the same change on both sides");
  assert.deepEqual(rebase(base, "a\nmine\nc\nd\n", "a\ntheirs\nc\nd\n"), { text: "a\ntheirs\nc\nd\n", kept: "mine" });
  assert.deepEqual(rebase(base, "a\nb\nmine\nc\nd\n", "a\nb\ntheirs\nc\nd\n"), { text: "a\nb\ntheirs\nc\nd\n", kept: "mine" }, "two insertions at the same place");
  assert.deepEqual(rebase(base, "a\nc\nd\n", "a\nb!\nc\nd\n"), { text: "a\nb!\nc\nd\n", kept: null }, "a deletion that collides keeps nothing to place");
});

test("revision numbers and the body's start", () => {
  assert.equal(revisionNumber(rev(12)), 12);
  assert.equal(revisionNumber(""), 0);
  assert.equal(revisionNumber(undefined), 0);
  assert.equal(TEXT.slice(bodyStart(TEXT)), BODY);
  assert.equal(bodyStart("# Bản nháp thường"), 0);
});

/* ── What the page shows for a block ── */

test("citations read [n], cross-references their label, gaps keep their words; code and formulas stay as written", () => {
  const ctx = { citationNumbers: new Map([["codd", 1], ["slide", 2]]), captions: new Map([["erd", "Hình 2.1"]]) };
  const shown = displayMarkdown("Theo [@codd] và [@la], xem [#erd] và [#thieu]. [CẦN BỔ SUNG: số liệu] `[@codd]` $x_{[#erd]}$ [liên kết](/doc/a)", ctx);
  assert.equal(
    shown,
    "Theo [\\[1\\]](#rp-cite:codd) và [\\[?\\]](#rp-cite:la), xem [Hình 2.1](#rp-ref:erd) và [\\[#thieu\\]](#rp-ref:thieu). [\\[CẦN BỔ SUNG: số liệu\\]](#rp-gap) `[@codd]` $x_{[#erd]}$ [liên kết](/doc/a)",
  );
  assert.equal(displayMarkdown("Không có dấu nào.", ctx), "Không có dấu nào.");
  assert.deepEqual(markerOf("#rp-cite:codd"), { kind: "citation", value: "codd" });
  assert.deepEqual(markerOf("#rp-ref:s%C6%A1-%C4%91%E1%BB%93"), { kind: "crossref", value: "sơ-đồ" });
  assert.deepEqual(markerOf("#rp-gap"), { kind: "gap" });
  assert.equal(markerOf("/doc/a"), null);
  assert.equal(markerOf(undefined), null);
  assert.equal(displayMarkdown("[@sơ-đồ]", { citationNumbers: new Map(), captions: new Map() }), "[\\[?\\]](#rp-cite:s%C6%A1-%C4%91%E1%BB%93)");
});

/* ── Typing must cost the editor alone: the layout text stays the same string, and what is read from the whole text waits ── */

const SLOT = "\uE000";

test("the layout text holds the open editor as one slot, the same for every key typed", () => {
  const closed = loaded();
  assert.equal(layoutText(closed, SLOT), TEXT);
  const open = editing(closed, "Đoạn một.");
  const laid = layoutText(open, SLOT);
  assert.equal(laid, TEXT.replace("Đoạn một.", SLOT));
  const typed = run(open, { type: "type", draft: "Đoạn một, viết dài hơn nhiều." }, { type: "type", draft: "" }, { type: "type", draft: "Khác hẳn [@codd]." });
  assert.equal(layoutText(typed, SLOT), laid);
  assert.equal(typed.text.includes("Khác hẳn [@codd]."), true);
});

test("only typing in the open editor may wait: any other change is read at once", () => {
  const open = editing(loaded(), "Đoạn một.");
  const typed = run(open, { type: "type", draft: "Đoạn một và thêm." });
  assert.equal(onlyTyped(open, typed), true);
  assert.equal(onlyTyped(typed, run(typed, { type: "type", draft: "" })), true);
  // A save beside the typing changes neither the text nor the editor.
  assert.equal(onlyTyped(typed, run(typed, { type: "send" })), true);
  // No editor open, or another one.
  assert.equal(onlyTyped(loaded(), loaded()), false);
  assert.equal(onlyTyped(typed, run(typed, { type: "close" })), false);
  assert.equal(onlyTyped(open, editing(loaded(), "Đoạn hai.")), false);
  // The header changed while the editor stayed open (a panel): the body is the same, the report is not.
  const retitled = run(typed, { type: "edit", text: typed.text.replace("title: A", "title: Một tên dài hơn") });
  assert.notEqual(retitled.session, null);
  assert.equal(onlyTyped(typed, retitled), false);
  // The same length typed over other text elsewhere is not typing in the editor.
  const elsewhere = { ...typed, text: typed.text.replace("Đoạn hai.", "Đoạn ba!!") };
  assert.equal(onlyTyped(typed, elsewhere), false);
});
