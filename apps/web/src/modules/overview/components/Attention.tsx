"use client";

import { APPS, type Tone } from "@/components/ui";
import { AlertCircleIcon, ClockIcon, type IconComponent, PlugIcon, UserPlusIcon } from "@/components/ui/icons";
import { overviewText } from "@/i18n/messages/overview";
import { resourceId } from "@/lib/api/client";
import { textOf, useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { appKeyOf } from "@/modules/knowledge/components/SourceIcon";
import { useKnowledgeBases, useMemberNames } from "@/modules/knowledge/queries";
import { accessLabel } from "@/modules/people/model";

import type { Source, WorkspaceOverview } from "../api";
import { useAccessRequests, useConnections, useServiceSla, useSources } from "../queries";

export interface Attn {
  id: string;
  tone: Tone;
  icon: IconComponent;
  title: string;
  desc: string;
  /** The one place its fix lives; none when someone else fixes it. */
  href?: string;
}

const RANK: Partial<Record<Tone, number>> = { danger: 0, warning: 1, accent: 2 };

/** "A", "A and B", "A, B and 3 others", in the interface language. */
export const names = (list: readonly string[]) => textOf(overviewText).attention.list(list);

/**
 * Needs attention (preview `attention()`): each item names a problem once and links to the one place its fix
 * lives. Knowledge work (submissions, issues, quality checks) is counted in Knowledge health instead.
 * `extra` is the next unfinished setup step. `items` is undefined while the lists load.
 */
export function useAttention(overview: WorkspaceOverview | undefined, extra: Attn | null): Attn[] | undefined {
  const { hasModule } = useWorkspace();
  const t = useMessages(overviewText).attention;
  const sources = useSources();
  const connections = useConnections();
  const access = useAccessRequests();
  const service = useServiceSla();
  // Names for the requests this list mentions (two late requests, the one access request): one batch read.
  const named = useMemberNames([...(service.data?.first ?? []), ...(access.data?.requests.slice(0, 1) ?? [])].map((r) => r.requester));
  const bases = useKnowledgeBases({ showLocked: true });
  const waiting = [sources, connections, access, service].some((q) => q.isPending && q.fetchStatus !== "idle");
  if (!overview || waiting) return undefined;

  const who = (member: string | undefined) => named.get(member ?? "") || t.someone;
  const baseName = new Map((bases.data ?? []).map((b) => [b.name ?? "", b.displayName ?? ""]));
  const kinds = new Map((overview.attentionItems ?? []).map((a) => [a.kind ?? "", a.itemCount ?? 0]));
  const out: Attn[] = [];

  /* Office queues past or near their response time (Requests module). */
  if (hasModule("requests") && service.data) {
    const { late, soon, first } = service.data;
    if (late || soon) {
      out.push({
        id: "sla",
        tone: late ? "danger" : "warning",
        icon: ClockIcon,
        title: late ? t.late(late) : t.dueSoon(soon),
        desc: t.slaDesc({ requests: first.map((r) => `${r.title ?? t.request} · ${who(r.requester)}`).join(", "), more: late && soon ? soon : 0 }),
        href: "/requests?tab=queue",
      });
    }
  }

  /* Sources: an expired account is one problem however many sources it stops; Reconnect fixes it. */
  if (sources.data) {
    const connByName = new Map((connections.data ?? []).map((c) => [c.name ?? "", c]));
    const expired = new Map<string, { app: string; list: Source[] }>();
    for (const s of sources.data) {
      const conn = connByName.get(s.connection);
      if (s.state === "REAUTHORIZATION_REQUIRED" || conn?.state === "REAUTHORIZATION_REQUIRED") {
        const app = APPS[appKeyOf(conn?.connector) as keyof typeof APPS]?.name ?? t.app;
        const entry = expired.get(s.connection) ?? { app, list: [] };
        entry.list.push(s);
        expired.set(s.connection, entry);
      } else if (s.state === "FAILED" || s.lastSync?.state === "FAILED") {
        out.push({
          id: `src-${s.name}`,
          tone: "danger",
          icon: AlertCircleIcon,
          title: t.syncFailed(s.displayName ?? t.aSource),
          desc: t.lastSyncFailed,
          href: `/studio?tab=sources&open=${resourceId(s.name)}`,
        });
      }
    }
    for (const [connection, { app, list }] of expired) {
      const kbs = [...new Set(list.map((s) => baseName.get(s.targetCollection)).filter((n): n is string => Boolean(n)))];
      out.push({
        id: `acc-${connection}`,
        tone: "danger",
        icon: PlugIcon,
        title: t.stoppedSyncing(names(list.map((s) => s.displayName ?? ""))),
        desc: t.accessExpired({ app, collections: names(kbs), count: kbs.length }),
        href: `/studio?tab=sources&view=accounts&reconnect=${resourceId(connection)}`,
      });
    }
  } else {
    // Without access to sources the read model still counts them; a source administrator fixes them.
    const n = (kinds.get("SOURCE_FAILING") ?? 0) + (kinds.get("CONNECTION_EXPIRED") ?? 0);
    if (n) out.push({ id: "src", tone: "danger", icon: PlugIcon, title: t.sourcesStopped(n), desc: t.adminCanReconnect });
  }

  /* Access requests: one row, linking to People › Access requests. */
  const open = access.data?.requests ?? [];
  if (open.length && access.data) {
    const { total, complete } = access.data;
    const r = open[0];
    const one = total === 1;
    // Who and where are named only when every open request is on the page read; otherwise the count says it.
    const people = new Set(open.map((x) => x.requester)).size;
    const kbs = [...new Set(open.map((x) => baseName.get(x.collection ?? "")).filter((n): n is string => Boolean(n)))];
    out.push({
      id: "req",
      tone: "warning",
      icon: UserPlusIcon,
      title: one
        ? t.askedFor({ who: who(r.requester), role: accessLabel(r.requestedRole) })
        : complete
          ? t.peopleWaiting(people)
          : t.requestsWaiting(total),
      desc: one ? [baseName.get(r.collection ?? ""), r.question && `“${r.question}”`].filter(Boolean).join(" · ") : complete ? t.toCollections(names(kbs)) : "",
      href: "/people?tab=requests",
    });
  } else if (!access.data && kinds.get("ACCESS_REQUESTS")) {
    const n = kinds.get("ACCESS_REQUESTS")!;
    out.push({ id: "req", tone: "warning", icon: UserPlusIcon, title: t.requestsWaiting(n), desc: "", href: "/people?tab=requests" });
  }

  if (extra) out.push(extra);
  // Most urgent first: broken, then waiting on you, then routine.
  return out.sort((a, b) => (RANK[a.tone] ?? 3) - (RANK[b.tone] ?? 3));
}
