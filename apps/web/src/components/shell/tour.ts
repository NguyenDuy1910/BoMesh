"use client";

import { LANDING_PATH } from "@/lib/navigation";
import { getSession } from "@/lib/session";

/** The product tour runs on New chat (and the sidebar around it). */
export const TOUR_PATH = "/chat";

export interface TourStep {
  id: string;
  /** What the step points at; the first match on screen. */
  sel: string;
  title: string;
  body: (ctx: { workspace: string; touch: boolean }) => string;
}

/**
 * The tour's steps in order (preview `features/chat.js` TOUR): New chat's Ask box, Getting started, then the sidebar's
 * Knowledge and New chat rows and Search. A step whose target isn't on screen is skipped.
 */
export const TOUR: readonly TourStep[] = [
  {
    id: "ask",
    sel: "#chat-ask",
    title: "Hỏi bất cứ điều gì",
    body: ({ workspace }) =>
      `Câu trả lời chỉ lấy từ các tài liệu bạn được xem trong ${workspace}, luôn kèm nguồn. Bạn có thể đính kèm tệp hoặc chọn phạm vi tìm; các gợi ý là câu hỏi mà người cùng vai trò với bạn hay hỏi.`,
  },
  {
    id: "start",
    sel: ".onb-start:not(.onb-start--done)",
    title: "Nên làm gì trước",
    body: () => "Ba bước đầu tiên, mỗi bước có nút riêng. Bước nào bạn đã làm sẽ tự được đánh dấu xong.",
  },
  {
    id: "knowledge",
    sel: "#nav-knowledge",
    title: "Tài liệu",
    body: () => "Mọi tài liệu của không gian làm việc, theo lĩnh vực, nghiệp vụ, loại tài liệu và đối tượng. Chọn một chủ đề để xem tài liệu của nó.",
  },
  {
    id: "chat",
    sel: "#nav-chat",
    title: "Trò chuyện mới",
    body: () => "Quay lại đây bất cứ lúc nào để bắt đầu cuộc trò chuyện mới. Các cuộc trò chuyện của bạn nằm trong mục Gần đây, phía dưới thanh bên.",
  },
  {
    id: "search",
    sel: "#side-search, #topbar-search",
    title: "Tìm mọi thứ",
    body: ({ touch }) => (touch ? "Tìm cuộc trò chuyện, tài liệu và trang." : "Tìm kiếm cuộc trò chuyện, tài liệu và trang, hoặc nhấn ⌘K."),
  },
];

/** The first on-screen element a step points at (phones show some controls in other places, or not at all). */
export function tourTarget(sel: string): Element | null {
  const width = document.body.clientWidth;
  return (
    [...document.querySelectorAll(sel)].find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.right > 4 && r.left < width - 4;
    }) ?? null
  );
}

/** The steps on screen right now, in tour order (their ids). */
export function shownTourSteps(): string[] {
  return TOUR.filter((s) => tourTarget(s.sel)).map((s) => s.id);
}

/**
 * The tour's length as the welcome card states it before New chat is open (preview `X.tour.count`): the Ask box,
 * Getting started when it will be on screen (`start`), and the sidebar targets that are on screen now — the same sidebar
 * the tour walks on New chat.
 */
export function tourLength(start: boolean): number {
  return TOUR.filter((s) => (s.id === "ask" ? true : s.id === "start" ? start : !!tourTarget(s.sel))).length;
}

/** New chat has finished loading: its Ask box is there and its member data (Getting started) has settled. */
export function canvasReady(): boolean {
  return !!document.querySelector("#chat-ask") && !document.querySelector(".chat-canvas[aria-busy='true']");
}

/*
 * The welcome card (modules/onboarding `WelcomeCard`, on the landing) greets a new member once per person and workspace on
 * this device. Answering it (Later, Escape) or ending the tour it offers — however the tour ends — records it as seen.
 */
const seenKey = (user: string, workspace: string) => `bomesh.tourSeen.${user}:${workspace}`;

export function welcomeSeen(user: string, workspace: string): boolean {
  return !!window.localStorage.getItem(seenKey(user, workspace));
}

export function markWelcomeSeen(user: string | undefined, workspace: string): void {
  if (user) window.localStorage.setItem(seenKey(user, workspace), String(Date.now()));
}

/**
 * Whether the welcome card will greet the person arriving at `path` in `workspace` (a new member's first visit to the
 * landing on this device). Joining confirms itself with a toast only when it won't: the card says hello in its place.
 */
export function welcomesOnArrival(workspace: string, path: string): boolean {
  const user = getSession()?.user.name;
  return path === LANDING_PATH && !!user && !welcomeSeen(user, workspace);
}
