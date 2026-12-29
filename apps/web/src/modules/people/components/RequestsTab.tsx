"use client";

import { Button } from "@heroui/react";
import Link from "next/link";
import { Fragment, useState, type ReactNode } from "react";

import { Disclosure, EmptyState, Gate, List, ListItem, Pager, SkeletonRows, UserAvatar, toast } from "@/components/ui";
import { CheckCheckIcon, HistoryIcon } from "@/components/ui/icons";
import { peopleText } from "@/i18n/messages/people";
import { errorMessage, resourceId } from "@/lib/api/client";
import { fmtNum, rel } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useKnowledgeBases, useMemberNames } from "@/modules/knowledge/queries";
import { overviewKeys } from "@/modules/overview/queries";

import { approveRequest, denyRequest, type AccessRequest } from "../api";
import { accessLabel } from "../model";
import { peopleKeys, useAccessRequestPages, usePeopleClient } from "../queries";

export const isPending = (r: AccessRequest) => r.state === "OPEN" || r.state === "NEEDS_INFO";

const PAGE = 20;

/** A catalog sentence with nodes for its values: each value goes in as a marker and comes back out as its node. */
function withNodes<K extends string>(sentence: (values: Record<K, string>) => string, nodes: Record<K, ReactNode>): ReactNode[] {
  const keys = Object.keys(nodes) as K[];
  const marks = Object.fromEntries(keys.map((k, i) => [k, `\u0000${i}\u0000`])) as Record<K, string>;
  return sentence(marks)
    .split(/\u0000(\d+)\u0000/)
    .map((part, i) => (i % 2 ? <Fragment key={i}>{nodes[keys[Number(part)]]}</Fragment> : part));
}

/** Access requests (preview `requestsTab`): pending requests to collections (Approve · Decline), then Recently decided. */
export function RequestsTab() {
  const { can } = useWorkspace();
  const { qc, ws } = usePeopleClient();
  const t = useMessages(peopleText);
  const query = useAccessRequestPages('state = "OPEN" OR state = "NEEDS_INFO"', "createTime desc", PAGE);
  const decidedQuery = useAccessRequestPages('state = "APPROVED" OR state = "DENIED"', "updateTime desc", PAGE);
  const bases = useKnowledgeBases({ showLocked: true });
  const [busy, setBusy] = useState<string | null>(null);
  const decide = can("members.create");
  const shownRows = [...(query.data?.requests ?? []), ...(decidedQuery.data?.requests ?? [])];
  const names = useMemberNames(shownRows.flatMap((r) => [r.requester, r.assignee]));

  const person = (member: string | undefined) => (member ? names.get(member) || undefined : undefined);
  const baseOf = (r: AccessRequest) => bases.data?.find((b) => b.name === r.collection);
  const sentence = (r: AccessRequest): ReactNode => {
    const base = baseOf(r);
    return withNodes(t.requests.wants, {
      who: (
        <span className="medium" translate="no">
          {person(r.requester) ?? t.common.someone}
        </span>
      ),
      role: <span className="medium">{accessLabel(r.requestedRole)}</span>,
      collection: base ? (
        <Link className="link" href={`/studio/collections/${resourceId(base.name)}?tab=access`} translate="no">
          {base.displayName}
        </Link>
      ) : (
        t.requests.aCollection
      ),
    });
  };

  async function act(r: AccessRequest, approve: boolean) {
    const requester = person(r.requester);
    const base = baseOf(r);
    setBusy(r.name ?? "");
    try {
      if (approve) await approveRequest(ws, r.name ?? "");
      else await denyRequest(ws, r.name ?? "");
      // Only the requests list and its badge change; what the requester can now read refetches in the background.
      await Promise.all([qc.invalidateQueries({ queryKey: peopleKeys.requests(ws) }), qc.invalidateQueries({ queryKey: [ws, "shell-badge", "access"] })]);
      void qc.invalidateQueries({ queryKey: [ws, "people", "analysis"] });
      void qc.invalidateQueries({ queryKey: overviewKeys.access(ws) });
      if (approve) toast(t.requests.approved({ who: requester, role: accessLabel(r.requestedRole), collection: base?.displayName }));
      else toast(t.requests.declined({ who: requester }), { tone: "accent" });
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    } finally {
      setBusy(null);
    }
  }

  const none = <EmptyState icon={CheckCheckIcon} boxed title={t.requests.emptyTitle} description={t.requests.emptyDescription} />;

  return (
    <Gate query={query} skeleton={<SkeletonRows rows={3} />}>
      {(page) => {
        const pending = page.requests ?? [];
        const decided = decidedQuery.data?.requests ?? [];
        return (
          <>
            {pending.length ? (
              <>
                <List>
                  {pending.map((r) => (
                    <ListItem
                      key={r.name}
                      className="ppl-req"
                      lead={<UserAvatar name={person(r.requester) ?? "?"} />}
                      title={sentence(r)}
                      label={t.requests.label({ who: person(r.requester) ?? t.common.someone })}
                      description={
                        <>
                          {r.question ? (
                            <q className="ppl-req__note" translate="no">
                              {r.question}
                            </q>
                          ) : null}
                          <span className="ppl-req__time">{rel(r.createTime)}</span>
                        </>
                      }
                      actions={
                        decide ? (
                          <>
                            <Button variant="ghost" size="sm" isDisabled={busy === r.name} onPress={() => void act(r, false)}>
                              {t.requests.decline}
                            </Button>
                            <Button variant="secondary" size="sm" isPending={busy === r.name} onPress={() => void act(r, true)}>
                              {t.requests.approve}
                            </Button>
                          </>
                        ) : null
                      }
                    />
                  ))}
                </List>
                {query.page > 1 || query.hasNext ? (
                  <Pager page={query.page} pageSize={PAGE} total={query.total} pageCount={pending.length} hasNext={query.hasNext} onPageChange={query.setPage} />
                ) : null}
              </>
            ) : (
              none
            )}
            {decided.length ? (
              <div className="mt-24">
                <Disclosure icon={HistoryIcon} title={t.requests.recent} summary={fmtNum(decidedQuery.total ?? decided.length)}>
                  <List>
                    {decided.map((r) => (
                      <ListItem
                        key={r.name}
                        className="ppl-req"
                        lead={<UserAvatar name={person(r.requester) ?? "?"} size="sm" />}
                        title={sentence(r)}
                        label={t.requests.label({ who: person(r.requester) ?? t.common.someone })}
                        description={t.requests.decided({ approved: r.state === "APPROVED", by: person(r.assignee), when: rel(r.closeTime ?? r.updateTime) })}
                      />
                    ))}
                  </List>
                  {decidedQuery.page > 1 || decidedQuery.hasNext ? (
                    <Pager page={decidedQuery.page} pageSize={PAGE} total={decidedQuery.total} pageCount={decided.length} hasNext={decidedQuery.hasNext} onPageChange={decidedQuery.setPage} />
                  ) : null}
                </Disclosure>
              </div>
            ) : null}
          </>
        );
      }}
    </Gate>
  );
}
