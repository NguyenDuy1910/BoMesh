import assert from "node:assert/strict";
import test from "node:test";

import type { DocEvent, DocState } from "../src/modules/work/report/save.ts";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { bodyStart, emptyDoc, rebase, reduceDoc, revisionNumber } = await import("../src/modules/work/report/save.ts");

const rev = (n: number) => `workspaces/w/artifacts/a/revisions/${n}`;
const HEADER = "---\nreport: 1\ntype: course\ntitle: A\n---\n";
const BODY = "\n# Mở đầu\n\nĐoạn một.\n\nĐoạn hai.\n";
const TEXT = HEADER + BODY;
const run = (state: DocState, ...events: DocEvent[]) => events.reduce(reduceDoc, state);
const loaded = (text = TEXT, n = 1) => run(emptyDoc, { type: "server", revision: rev(n), text });
/** The document as typed: `from` in the text becomes `to`. */
const typed = (state: DocState, from: string, to: string): DocEvent => ({ type: "edit", text: state.text.replace(from, to) });

test("a revision read from the server is shown when nothing is unsaved", () => {
  const s = loaded();
  assert.deepEqual({ text: s.text, base: s.base, revision: s.revision, status: s.status }, { text: TEXT, base: TEXT, revision: rev(1), status: "saved" });
  const next = run(s, { type: "server", revision: rev(2), text: TEXT.replace("Đoạn một.", "Trợ lý viết lại.") });
  assert.equal(next.text.includes("Trợ lý viết lại."), true);
  assert.equal(next.status, "saved");
  assert.equal(revisionNumber(next.revision), 2);
});

test("what is typed while a commit is in flight is neither lost nor overwritten by the read of that commit", () => {
  let s = loaded();
  s = run(s, typed(s, "Đoạn một.", "Đoạn một, sửa."));
  assert.equal(s.status, "waiting");
  s = run(s, { type: "send" });
  const sent = s.sending;
  assert.equal(s.status, "saving");
  // The person keeps typing before the server answers.
  s = run(s, typed(s, "Đoạn một, sửa.", "Đoạn một, sửa thêm nữa."));
  s = run(s, { type: "sent", revision: rev(2) });
  assert.equal(s.base, sent);
  assert.equal(s.status, "waiting", "the later typing still waits for its own commit");
  assert.equal(s.text.includes("sửa thêm nữa."), true);
  // The page now reads revision 2 back (the text that was sent): it must not replace what is on screen.
  s = run(s, { type: "server", revision: rev(2), text: sent! });
  assert.equal(s.text.includes("sửa thêm nữa."), true);
  assert.equal(s.theirs, null);
  // An older read arriving late is ignored too.
  assert.equal(run(s, { type: "server", revision: rev(1), text: TEXT }), s);
  s = run(s, { type: "send" }, { type: "sent", revision: rev(3) });
  assert.equal(s.status, "saved");
  assert.equal(s.text, s.base);
});

test("a newer revision never replaces unsaved typing: it waits, and a reload re-applies what was typed", () => {
  let s = loaded();
  s = run(s, typed(s, "Đoạn hai.", "Đoạn hai của tôi."));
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
});

test("typing that touches the lines the server changed is kept for the person to place", () => {
  let s = loaded();
  s = run(s, typed(s, "Đoạn một.", "Đoạn một của tôi."));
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

