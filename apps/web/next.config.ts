import path from "node:path";

import { loadEnvConfig } from "@next/env";
import type { NextConfig } from "next";

const repositoryRoot = path.resolve(__dirname, "../..");
// Only the public values are for this app: the rest of the root `.env` is the backend's (its proxy, its keys) and
// must not steer `next build` — a backend-only HTTPS_PROXY sent the font downloads through a proxy that was down.
// `parsedEnv` holds just what this call added, so variables set in the real environment stay.
const { parsedEnv } = loadEnvConfig(repositoryRoot, process.env.NODE_ENV !== "production", undefined, true);
for (const key of Object.keys(parsedEnv ?? {})) if (!key.startsWith("NEXT_PUBLIC_")) delete process.env[key];
const nextConfig: NextConfig = {
  // The web app is run from `apps/web/`, while local configuration lives at
  // the repository root. Explicitly define public values so production builds
  // inline the same values that `next dev` receives from `@next/env`.
  env: {
    NEXT_PUBLIC_BOMESH_API_URL: process.env.NEXT_PUBLIC_BOMESH_API_URL ?? "",
    NEXT_PUBLIC_GOOGLE_CLIENT_ID: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? "",
    NEXT_PUBLIC_BOMESH_DEV_ADAPTERS: process.env.NEXT_PUBLIC_BOMESH_DEV_ADAPTERS ?? "",
  },
  // A production build beside a running `next dev` (measurements): NEXT_DIST_DIR=.next/prod keeps both apart.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Self-contained server (`.next/standalone/server.js`) for the container image.
  output: "standalone",
  devIndicators: false,
  reactCompiler: false,
  turbopack: {
    // Keep module resolution at the app that owns Next.js dependencies.
    root: __dirname,
  },
  // Addresses retired by the current IA (preview router aliases): old bookmarks and links land on their new home.
  // Next passes the request's query through, with the destination's own keys taking precedence.
  async redirects() {
    const libraryTab = (value: string, destination: string) => ({
      source: "/knowledge/library",
      has: [{ type: "query" as const, key: "tab", value }],
      destination,
      permanent: true,
    });
    /** The retired Work wizard (`/work/new?workflow=&space=&docs=`): making something happens in New chat. A quiz opens
     *  Practice, a draft Report, anything else Ask; `docs` becomes `doc`. `space` passes through unchanged (New chat
     *  takes the same key); the leftover `workflow` and `docs` keys are ignored by New chat and dropped when it takes
     *  the address. First match wins, so each workflow's rule with documents comes before the one without. */
    const oldWorkWizard = (workflow: string | null, docs: boolean, destination: string) => {
      const has = [
        ...(workflow ? [{ type: "query" as const, key: "workflow", value: workflow }] : []),
        ...(docs ? [{ type: "query" as const, key: "docs", value: "(?<docs>.+)" }] : []),
      ];
      return { source: "/work/new", ...(has.length ? { has } : {}), destination, permanent: true };
    };
    return [
      // Clients that ask for /favicon.ico regardless of the page's <link rel="icon"> get the app icon (app/icon.svg),
      // instead of the catch-all rendering the whole workspace shell as a not-found page.
      { source: "/favicon.ico", destination: "/icon.svg", permanent: true },
      // `/` is where BoMesh opens, never a sign-in page: the landing (New chat, `LANDING_PATH`), which the workspace
      // shell opens in the caller's workspace, else as a visitor of a public one, else on the welcome page. Answered
      // here, so no page has to load and hydrate only to navigate away.
      { source: "/", destination: "/chat", permanent: false },
      // Home was retired: its old address, like the Inbox page's, opens the landing (New chat, `LANDING_PATH`).
      { source: "/home", destination: "/chat", permanent: true },
      { source: "/inbox", destination: "/chat", permanent: true },
      // All conversations and the Recent page became the sidebar's Recent list.
      { source: "/chats", destination: "/chat", permanent: true },
      { source: "/recent", destination: "/chat", permanent: true },
      { source: "/bases", destination: "/studio?tab=collections", permanent: true },
      { source: "/bases/:id", destination: "/studio/collections/:id", permanent: true },
      { source: "/documents", destination: "/studio?tab=documents", permanent: true },
      // Knowledge health's old tabs (?tab=details|duplicates) land on Documents → Quality (`studioAddress`).
      { source: "/knowledge-health", destination: "/studio", permanent: true },
      { source: "/sources", destination: "/studio?tab=sources", permanent: true },
      { source: "/connections", destination: "/studio?tab=sources&view=accounts", permanent: true },
      { source: "/knowledge/browse", destination: "/knowledge", permanent: true },
      // My contributions was retired: what you sent is among My files, and a contribution (`?open=`) opens over it.
      { source: "/contributions", destination: "/knowledge/library?tab=files", permanent: true },
      libraryTab("contributions", "/knowledge/library?tab=files"),
      libraryTab("recent", "/chat"),
      { source: "/access", destination: "/people", permanent: true },
      { source: "/p/models", destination: "/p/health", permanent: true },
      oldWorkWizard("QUIZ", true, "/chat?mode=practice&doc=:docs"),
      oldWorkWizard("QUIZ", false, "/chat?mode=practice"),
      oldWorkWizard("DRAFT", true, "/chat?mode=report&doc=:docs"),
      oldWorkWizard("DRAFT", false, "/chat?mode=report"),
      oldWorkWizard(null, true, "/chat?doc=:docs"),
      oldWorkWizard(null, false, "/chat"),
    ];
  },
};

export default nextConfig;
