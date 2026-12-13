"use client";

import { Button } from "@heroui/react";
import { AlertCircle, ArrowUpRight, CheckCircle2, ChevronDown, ChevronUp, Cpu, FileText, Layers, RefreshCw, Search, Server, Sparkles } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Callout, DataTable, Disclosure, EmptyState, ErrorState, ItemIcon, LinkButton, List, ListItem, Page, PageHeader, PreviewChip, Section, SkeletonRows, StatusChip, toast } from "@/components/ui";
import { platformText } from "@/i18n/messages/platform";
import { platformOpsText } from "@/i18n/messages/platform-ops";
import { fmtDate, rel, relInline } from "@/lib/format";
import { serverText, useMessages } from "@/lib/i18n";

import type { Component, Incident } from "../api";
import { errorCategoryLabel, fmtIncidentDuration, serviceStatus, unhealthyComponents, type ServiceStatus } from "../model";
import { useComponents, useIncidents } from "../queries";

type ModelCopy = keyof (typeof platformOpsText)["vi"]["health"]["models"];

/** Preview `D.pModels` (words: `platformOpsText.health.models`), keyed by the deployment setting that configures each model. */
const MODEL_COPY: Record<string, { copy: ModelCopy; icon: typeof Sparkles }> = {
  OPENROUTER_MODEL: { copy: "answers", icon: Sparkles },
  OPENAI_MODEL: { copy: "answers", icon: Sparkles },
  EMBEDDING_MODEL: { copy: "search", icon: Search },
  BOMESH_DOCLING_MODEL: { copy: "reading", icon: FileText },
  BOMESH_CONTEXTUALIZATION_MODEL: { copy: "context", icon: Layers },
};

/** Components whose trouble slows document processing: the banner then points to Indexing by workspace. */
const PROCESSING = ["components/vector-index", "components/embedding-model"];

/** A component's name: product words for the known ones (`platformOpsText.health.components`), the server's name otherwise. */
function componentName(c: Pick<Component, "name" | "displayName">, names: Readonly<Record<string, string>>): string {
  return names[c.name ?? ""] ?? serverText(c.displayName ?? "");
}

/** Preview services order: outages first, then anything not operational, healthy last. */
const SERVICE_RANK: Record<ServiceStatus, number> = { down: 0, degraded: 1, not_configured: 1, operational: 2 };

function ServiceChip({ state }: { state: Component["state"] }) {
  const t = useMessages(platformOpsText);
  const s = serviceStatus(state);
  if (s === "not_configured") return <StatusChip label={t.health.notConfigured} tone="default" dot={false} />;
  return <StatusChip kind="service" value={s} />;
}

/** What an ongoing incident says about a component (expandable service note). */
function noteFor(component: Component, incidents: readonly Incident[], t: (typeof platformOpsText)["vi"]["health"]): string | null {
  const ongoing = incidents.find((i) => i.component === component.name && i.state === "ONGOING");
  if (ongoing) return t.ongoingNote({ cause: errorCategoryLabel(ongoing.errorCategory), since: relInline(ongoing.startTime) });
  if (component.state === "NOT_CONFIGURED") return component.setting ? t.setIn(component.setting) : t.notSetUp;
  return null;
}

/** Preview `P.pHealth`: service health and impact, AI capabilities (read-only settings), incidents. */
export function HealthPage() {
  const msg = useMessages();
  const shared = useMessages(platformText).shared;
  const t = useMessages(platformOpsText).health;
  const components = useComponents();
  const incidents = useIncidents();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([components.refetch(), incidents.refetch()]);
      toast(t.refreshed);
    } finally {
      setRefreshing(false);
    }
  };

  const updated = components.dataUpdatedAt ? t.updated(relInline(components.dataUpdatedAt)) : undefined;
  const all = components.data ?? [];
  const incidentList = incidents.data ?? [];
  const services = all.filter((c) => c.kind === "SERVICE");
  const models = all.filter((c) => c.kind === "AI_MODEL");
  const bad = unhealthyComponents(all);
  const nameOf = (c: Pick<Component, "name" | "displayName">) => componentName(c, t.components);
  const incidentName = (name: string | undefined) => {
    const c = all.find((x) => x.name === name);
    return c ? nameOf(c) : t.aService;
  };

  const banner = (): ReactNode => {
    if (!bad.length) return <Callout tone="success" title={t.allOperational} />;
    const tone = bad.some((c) => c.state === "DOWN") ? "danger" : "warning";
    const action = bad.some((c) => PROCESSING.includes(c.name ?? "")) ? (
      <LinkButton href="/p/indexing" icon={ArrowUpRight}>
        {t.indexingByWorkspace}
      </LinkButton>
    ) : undefined;
    if (bad.length > 1) return <Callout tone={tone} title={t.needAttention(bad.length)} description={bad.map(nameOf).join(", ")} actions={action} />;
    const c = bad[0];
    return (
      <Callout
        tone={tone}
        title={c.state === "DOWN" ? t.isDown(nameOf(c)) : t.isDegraded(nameOf(c))}
        description={noteFor(c, incidentList, t) ?? undefined}
        actions={action}
      />
    );
  };

  const resolved = incidentList.filter((i) => i.state === "RESOLVED");
  const ongoing = incidentList.filter((i) => i.state === "ONGOING");

  return (
    <Page>
      <PageHeader
        title={msg.nav.systemHealth}
        meta={updated}
        chips={<PreviewChip tooltip={shared.previewTip} />}
        actions={
          <Button variant="tertiary" isPending={refreshing} onPress={() => void refresh()}>
            <RefreshCw className="i" aria-hidden />
            {t.refresh}
          </Button>
        }
      />
      {components.isError && !components.data ? (
        <ErrorState error={components.error} onRetry={components.refetch} />
      ) : components.isPending ? (
        <SkeletonRows rows={7} />
      ) : !all.length ? (
        <EmptyState icon={Server} title={t.emptyTitle} description={t.emptyDescription} boxed />
      ) : (
        <>
          <div className="pf-banner">{banner()}</div>
          <Section title={t.services}>
            <DataTable
              label={t.services}
              rows={[...services].sort((a, b) => SERVICE_RANK[serviceStatus(a.state)] - SERVICE_RANK[serviceStatus(b.state)])}
              getRowId={(c) => c.name ?? ""}
              onRowAction={(c) => {
                if (!noteFor(c, incidentList, t)) return;
                const key = c.name ?? "";
                setOpen((o) => ({ ...o, [key]: !(o[key] ?? c.state !== "HEALTHY") }));
              }}
              columns={[
                {
                  id: "name",
                  header: t.service,
                  primary: true,
                  cell: (c) => {
                    const note = noteFor(c, incidentList, t);
                    const expanded = Boolean(note) && (open[c.name ?? ""] ?? c.state !== "HEALTHY");
                    return (
                      <div className="stack">
                        <span className="cell-title pf-svc" aria-expanded={note ? expanded : undefined}>
                          {nameOf(c)}
                          {note ? expanded ? <ChevronUp className="i i-sm muted" aria-hidden /> : <ChevronDown className="i i-sm muted" aria-hidden /> : null}
                        </span>
                        {expanded ? <span className="pf-note">{note}</span> : null}
                      </div>
                    );
                  },
                },
                { id: "status", header: shared.status, cell: (c) => <ServiceChip state={c.state} /> },
                {
                  id: "checked",
                  header: t.lastChecked,
                  align: "end",
                  mobileLabel: t.checked,
                  className: "pf-nowrap",
                  cell: (c) => <span className="muted num pf-checked">{c.checkTime ? rel(c.checkTime) : "—"}</span>,
                },
              ]}
            />
          </Section>
          <Section title={t.ai} description={t.aiDescription}>
            <List className="pf-models">
              {models.map((m) => {
                const known = m.setting ? MODEL_COPY[m.setting] : undefined;
                const copy = known ? t.models[known.copy] : undefined;
                return (
                  <ListItem
                    key={m.name}
                    lead={<ItemIcon icon={known?.icon ?? Cpu} tone={m.state === "HEALTHY" ? undefined : "warning"} size="sm" />}
                    title={copy?.name ?? nameOf(m)}
                    description={
                      <>
                        {copy?.description ?? nameOf(m)}
                        {m.setting ? (
                          <span className="pf-setting">
                            {t.configuredVia} <code className="mono">{m.setting}</code>
                          </span>
                        ) : null}
                      </>
                    }
                    actions={
                      <span className="pf-model-trail">
                        <ServiceChip state={m.state} />
                        {m.model ? (
                          <span className="t-xs muted mono" translate="no">
                            {m.model}
                          </span>
                        ) : null}
                      </span>
                    }
                  />
                );
              })}
            </List>
          </Section>
          <section className="section" aria-label={t.recentIncidents}>
            <Disclosure
              icon={ongoing.length ? AlertCircle : CheckCircle2}
              title={t.recentIncidents}
              summary={ongoing.length ? t.incidentsOngoing({ ongoing: ongoing.length, resolved: resolved.length }) : t.incidentsResolved(resolved.length)}
            >
              {incidents.isError && !incidents.data ? (
                <ErrorState error={incidents.error} onRetry={incidents.refetch} compact />
              ) : incidentList.length ? (
                <List>
                  {/* What's still going on comes first; then the resolved ones, newest first (API order). */}
                  {[...ongoing, ...resolved].map((i) => {
                    const end = i.endTime ? Date.parse(i.endTime) : Date.now();
                    const dur = end - Date.parse(i.startTime ?? "");
                    return (
                      <ListItem
                        key={i.name}
                        lead={<ItemIcon icon={i.state === "RESOLVED" ? CheckCircle2 : AlertCircle} tone={i.state === "RESOLVED" ? "success" : "warning"} size="sm" />}
                        title={`${incidentName(i.component)}: ${errorCategoryLabel(i.errorCategory).toLowerCase()}`}
                        description={i.state === "RESOLVED" ? t.resolved : t.ongoing}
                        meta={`${fmtDate(i.startTime)} · ${Number.isFinite(dur) ? fmtIncidentDuration(dur) : "—"}`}
                      />
                    );
                  })}
                </List>
              ) : (
                <p className="t-sm muted">{t.noIncidents}</p>
              )}
            </Disclosure>
          </section>
        </>
      )}
    </Page>
  );
}
