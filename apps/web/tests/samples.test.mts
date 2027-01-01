import assert from "node:assert/strict";
import test from "node:test";

// Resolves the modules' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { ownFileRequest, placeInSource, quizSetup, samplesFor, sampleStart, samplesOfKinds } = await import("../src/modules/samples/model.ts");
const { isNewMember, ownStarters } = await import("../src/modules/chat/newChat.ts");
const { aiQuotaOf } = await import("../src/modules/chat/quota.ts");
const { MEMBER_NAV, YOUR_WORK_NAV, canSeeNavItem } = await import("../src/lib/navigation.ts");

const quiz = { name: "samples/quiz", kind: "QUIZ", featured: true, prompt: "Tạo đề về chuẩn hóa", outline: { questionCount: 5, difficulty: "EASY" } } as const;
const exam = { name: "samples/exam", kind: "QUIZ", outline: { questionCount: 15, difficulty: "MEDIUM", timeLimitMinutes: 30 } } as const;
const answer = { name: "samples/answer", kind: "ANSWER", featured: true, prompt: "Khi nào bị cảnh báo?" } as const;
const report = { name: "samples/report", kind: "REPORT", featured: true, prompt: "Viết báo cáo phòng khám" } as const;
const ALL = [exam, report, quiz, answer];

test("an empty screen gets the kinds it asks for, the featured one first, never the same twice", () => {
  assert.deepEqual(samplesOfKinds(ALL, ["QUIZ", "REPORT"]), [quiz, report]);
  assert.deepEqual(samplesOfKinds(ALL, ["QUIZ", "QUIZ", "QUIZ"]), [quiz, exam]);
});

test("a quick start takes the sample made with its template, else one whose document fits it", () => {
  const made = { ...report, template: "internship", starts: [{ template: "project", prompt: "Viết đồ án" }] };
  assert.deepEqual(sampleStart([quiz, made], "internship"), { sample: made, prompt: made.prompt });
  assert.deepEqual(sampleStart([quiz, made], "project"), { sample: made, prompt: "Viết đồ án" });
  assert.equal(sampleStart([quiz, made], "thesis"), null);
});

test("a template starts from the chosen document; the documents offered fit it, each once", () => {
  const quick = (prompt: string) => [{ template: "quick", prompt }];
  const network = { ...exam, name: "samples/network", template: "exam", prompt: "Đề mạng", starts: quick("5 câu về mạng"), source: { fileName: "mang.pdf" } };
  const logic = { ...exam, name: "samples/logic", template: "deep", prompt: "Đào sâu logic", starts: quick("5 câu về logic"), source: { fileName: "logic.pdf" } };
  const again = { ...logic, name: "samples/logic-2" };
  assert.equal(sampleStart([network, logic], "quick", "logic")?.prompt, "5 câu về logic");
  // A document that doesn't fit the template gives way to one that does.
  assert.equal(sampleStart([network, logic], "exam", "logic")?.sample, network);
  assert.deepEqual(samplesFor([network, logic, again], "quick"), [network, logic]);
  assert.deepEqual(samplesFor([network, logic], "deep"), [logic]);
});

test("the request for one's own file keeps the settings and none of the sample's subject", () => {
  assert.match(ownFileRequest(quiz), /5/);
  assert.ok(ownFileRequest(quiz).includes(quizSetup(quiz)));
  assert.doesNotMatch(ownFileRequest(quiz), /chuẩn hóa/);
  assert.doesNotMatch(ownFileRequest(report, "Báo cáo thực tập"), /phòng khám/);
  assert.equal(ownFileRequest(answer), "Khi nào bị cảnh báo?");
});

test("a place in the source reads inside a sentence", () => {
  assert.equal(placeInSource("Trang 5 · Điều 18"), "trang 5");
  assert.equal(placeInSource(undefined), "");
});

test("a new member is one of the last 30 days; an unknown join time is not new", () => {
  const now = Date.parse("2026-03-31T00:00:00Z");
  assert.equal(isNewMember("2026-03-10T00:00:00Z", now), true);
  assert.equal(isNewMember("2026-02-01T00:00:00Z", now), false);
  assert.equal(isNewMember(undefined, now), false);
});

test("the workspace's own starters: the caller's role first, else those for everyone", () => {
  const starters = [{ title: "A", prompt: " Học phí? ", roles: [] }, { title: "B", prompt: "Duyệt gì?", roles: ["roles/admin"] }, { prompt: " " }];
  assert.deepEqual(ownStarters(starters, ["roles/admin"]).map((s) => s.prompt), ["Duyệt gì?"]);
  assert.deepEqual(ownStarters(starters, ["roles/member"]).map((s) => s.prompt), ["Học phí?"]);
  assert.deepEqual(ownStarters(undefined, []), []);
});

test("the AI allowance is silent below 80 percent, then speaks, then stops sending", () => {
  assert.equal(aiQuotaOf(undefined), null);
  assert.equal(aiQuotaOf({ state: "OK", usedPercent: 79 }), null);
  assert.equal(aiQuotaOf({ state: "OK" }), null);
  assert.deepEqual(aiQuotaOf({ state: "NEAR_LIMIT", usedPercent: 80, limitScope: "MEMBER", resetTime: "2026-04-01T00:00:00Z" }), { percent: 80, out: false, shared: false, resetTime: "2026-04-01T00:00:00Z" });
  // A limit of zero is reached with nothing used.
  assert.equal(aiQuotaOf({ state: "LIMIT_REACHED", limitScope: "WORKSPACE" })?.out, true);
  assert.equal(aiQuotaOf({ state: "LIMIT_REACHED", limitScope: "WORKSPACE" })?.shared, true);
});

test("Requests and Spaces are listed while they hold something, and for who can set them up", () => {
  const seen = (offers: { requests: boolean; spaces: boolean }, admin = false) =>
    [...MEMBER_NAV, ...YOUR_WORK_NAV].filter((item) => canSeeNavItem(item, { can: () => admin, hasModule: () => true, offers })).map((item) => item.id);
  const none = seen({ requests: false, spaces: false });
  assert.ok(!none.includes("requests") && !none.includes("spaces") && none.includes("work"));
  assert.ok(seen({ requests: true, spaces: false }).includes("requests"));
  assert.ok(seen({ requests: false, spaces: false }, true).includes("spaces"));
});
