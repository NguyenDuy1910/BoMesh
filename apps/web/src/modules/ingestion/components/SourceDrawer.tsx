"use client";

import { Button, Card, Dropdown, Separator } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Callout, ChoiceGroup, Disclosure, EmptyState, IconButton, KeyValue, LinkButton, List, ListItem, SkeletonRows, StatusChip } from "@/components/ui";
import {
  ArrowUpRightIcon,
  BookIcon,
  ClockIcon,
  FolderIcon,
  HistoryIcon,
  MoreIcon,
  PauseIcon,
  PlayIcon,
  PlugIcon,
  RefreshIcon,
  TrashIcon,
} from "@/components/ui/icons";
import { ingestionText } from "@/i18n/messages/ingestion";
import { resourceId } from "@/lib/api/client";
import { fmtDateTime, plural, rel, relFuture } from "@/lib/format";
import { serverText, useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useItem } from "@/modules/knowledge/queries";

import type { SourceActions } from "../actions";
import type { Connection, Source, Sync } from "../api";
import { accountLabel, accountStatus, accountUser, appName, canTogglePause, lastSyncText, POLICY, policyChoices, policyOf, scopeText, sourceName, sourceStatus, syncDeltaText, syncedWithIssues, syncStatus } from "../model";
import { openReconnect } from "../overlays";
import { useRecentSyncs, useSource } from "../queries";
import { draftDirty, draftFrom, nextSyncAt, scheduleText, tzShort, type ScheduleDraft } from "../schedule";
import { ScheduleFields } from "./ScheduleFields";
import { Sheet, SheetSection } from "./Sheet";
import { CollectionLink, SourceAppIcon, SourceStatusChip, useParamState, useSyncIndex } from "./shared";

/** Studio → Sync history filtered to one source. */
export const historyHref = (source: string | undefined) => `/studio?tab=sources&view=history&source=${resourceId(source)}`;

/** The source drawer (preview `DR['src-source']`), opened by `?open=<source id>`. */
export function SourceDrawer({
  sourceId,
  focus,
  connections,
  actions,
  onOpenSync,
}: {
  sourceId: string | null;
  focus: string | null;
  connections: ReadonlyMap<string, Connection>;
  actions: SourceActions;
  onOpenSync: (sync: Sync) => void;
}) {
  const t = useMessages(ingestionText);
  const { set } = useParamState();
  const { name: workspace } = useWorkspace();
  const query = useSource(sourceId ? `${workspace}/sources/${sourceId}` : null);
  const close = () => set({ open: null, focus: null });
  const source = query.data;

  if (!sourceId) return <Sheet isOpen={false} onClose={close} title="">{null}</Sheet>;
  if (!source) {
    return (
      <Sheet isOpen onClose={close} title={query.isError ? t.common.sourceDisconnected : t.common.source}>
        {query.isError ? <EmptyState icon={PlugIcon} title={t.source.gone} description={t.source.goneDesc} /> : <SkeletonRows rows={5} />}
      </Sheet>
    );
  }
  return <SourceSheet source={source} focus={focus} connections={connections} actions={actions} onClose={close} onOpenSync={onOpenSync} />;
}

function SourceSheet({
  source,
  focus,
  connections,
  actions,
  onClose,
  onOpenSync,
}: {
  source: Source;
  focus: string | null;
  connections: ReadonlyMap<string, Connection>;
  actions: SourceActions;
  onClose: () => void;
  onOpenSync: (sync: Sync) => void;
}) {
  const { can } = useWorkspace();
  const t = useMessages(ingestionText);
  const router = useRouter();
  const manage = can("sources.create");
  const connection = connections.get(source.connection);
  const collection = useItem(source.targetCollection);
  const collectionName = collection.data?.displayName;
  const syncs = useRecentSyncs(source.name ?? "", 5);
  const status = sourceStatus(source);
  const syncing = status === "syncing";
  const paused = status === "paused";
  const waiting = source.pendingDocumentCount ?? 0;
  const [policyOpen, setPolicyOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(focus === "schedule");

  useEffect(() => {
    if (focus !== "schedule") return;
    setScheduleOpen(true);
    const frame = requestAnimationFrame(() => document.getElementById("src-sched")?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [focus]);

  const menu = manage ? (
    <Dropdown>
      <IconButton icon={MoreIcon} tip={t.source.more} showTip={false} />
      <Dropdown.Popover placement="bottom end">
        <Dropdown.Menu
          aria-label={t.source.menu}
          onAction={(key) => {
            if (key === "history") router.push(historyHref(source.name));
            if (key === "disconnect") void actions.disconnect(source, collectionName).then((done) => done && onClose());
          }}
        >
          <Dropdown.Item id="history" textValue={t.common.viewHistory}>
            <HistoryIcon className="i" aria-hidden />
            {t.common.viewHistory}
          </Dropdown.Item>
          <Separator />
          <Dropdown.Item id="disconnect" textValue={t.common.disconnect} variant="danger">
            <TrashIcon className="i" aria-hidden />
            {t.common.disconnect}
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  ) : null;

  // One primary: the state's fix (Reconnect when expired, Process when files wait), else Sync now.
  let footer = null;
  if (manage) {
    const syncNow = (primary: boolean) => (
      <Button variant={primary ? "primary" : "secondary"} isDisabled={!connection || paused} isPending={syncing} onPress={() => void actions.syncNow(source)}>
        <RefreshIcon className="i" aria-hidden />
        {syncing ? t.common.syncingNow : t.common.syncNow}
      </Button>
    );
    if (status === "reconnect")
      footer = (
        <Button variant="primary" onPress={() => openReconnect(source.connection)}>
          {t.common.reconnect}
        </Button>
      );
    else if (waiting && !syncing)
      footer = (
        <>
          {syncNow(false)}
          <Button variant="primary" onPress={() => void actions.process(source)}>
            <PlayIcon className="i" aria-hidden />
            {t.common.process(waiting)}
          </Button>
        </>
      );
    else
      footer = (
        <>
          <Button variant="secondary" isDisabled={syncing || !canTogglePause(source)} onPress={() => void actions.togglePause(source)}>
            {paused ? <PlayIcon className="i" aria-hidden /> : <PauseIcon className="i" aria-hidden />}
            {paused ? t.common.resume : t.common.pause}
          </Button>
          {syncNow(true)}
        </>
      );
  }

  const app = connection?.connector;
  const policy = POLICY[policyOf(source)];
  return (
    <Sheet
      isOpen
      onClose={onClose}
      lead={<SourceAppIcon source={source} connections={connections} size="lg" />}
      title={sourceName(source)}
      description={appName(app)}
      headActions={menu}
      footer={footer}
    >
      <Summary source={source} connection={connection} collectionName={collectionName} syncs={syncs.data} onOpenSync={onOpenSync} documents={collection.data?.collection?.documentCount} />
      <SheetSection title={t.source.content}>
        <List>
          <ListItem lead={app === "connectors/google_drive" ? <FolderIcon className="i muted" aria-hidden /> : <BookIcon className="i muted" aria-hidden />} title={scopeText(source)} contentTitle />
        </List>
      </SheetSection>
      {manage ? (
        <SheetSection title={t.source.settings} id="src-sched">
          <div className="stack gap-8">
            <Disclosure icon={policy.icon} title={t.policy.label} summary={t.policy[policy.css].label} isOpen={policyOpen} onOpenChange={setPolicyOpen}>
              <PolicyForm source={source} manage actions={actions} />
            </Disclosure>
            <Disclosure icon={ClockIcon} title={t.schedule.title} summary={scheduleText(source.schedule)} isOpen={scheduleOpen} onOpenChange={setScheduleOpen}>
              <ScheduleForm key={`${source.name}-${source.etag}`} source={source} actions={actions} />
            </Disclosure>
          </div>
        </SheetSection>
      ) : (
        <SheetSection title={t.policy.label} id="src-policy">
          <PolicyForm source={source} manage={false} actions={actions} />
        </SheetSection>
      )}
      <RecentSyncs source={source} syncs={syncs.data} isPending={syncs.isPending} onOpenSync={onOpenSync} />
    </Sheet>
  );
}

function Summary({
  source,
  connection,
  collectionName,
  documents,
  syncs,
  onOpenSync,
}: {
  source: Source;
  connection: Connection | undefined;
  collectionName: string | undefined;
  documents: number | undefined;
  syncs: readonly Sync[] | undefined;
  onOpenSync: (sync: Sync) => void;
}) {
  const t = useMessages(ingestionText);
  const status = sourceStatus(source);
  const byName = useSyncIndex(syncs);
  const lastError = byName.get(source.lastSync?.sync ?? "")?.error?.message;
  const app = appName(connection?.connector);
  const waiting = source.pendingDocumentCount ?? 0;
  let top = null;
  if (status === "reconnect")
    top = <Callout tone="danger" title={t.common.accessExpired({ app })} description={t.source.expiredDesc({ user: accountUser(connection), collection: collectionName })} />;
  else if (status === "failed") top = <Callout tone="danger" title={t.source.lastFailed} description={lastError ? serverText(lastError) : t.source.syncAgain} />;
  else if (!connection) top = <Callout tone="warning" title={t.common.noAccount} description={t.source.accountGone} />;
  else if (status === "paused") top = <Callout title={t.common.paused} description={t.source.pausedDesc} />;
  else if (status === "syncing") {
    const n = (source.lastSync?.addedCount ?? 0) + (source.lastSync?.updatedCount ?? 0);
    top = (
      <Card variant="secondary" className="src-live">
        <span className="medium">{t.source.syncingSoFar(n)}</span>
      </Card>
    );
  }
  // The fix (Process) is the footer's primary; the alert only explains.
  if (!top && waiting) top = <Callout tone="accent" title={t.common.waitingToProcess(waiting)} description={t.source.waitingDesc} />;
  // Files that couldn't be read are their own problem, shown beside any other note.
  let issues = null;
  if (syncedWithIssues(source)) {
    const run = byName.get(source.lastSync?.sync ?? "");
    issues = (
      <Callout
        tone="warning"
        title={t.common.unreadInLastSync(source.lastSync?.failedCount ?? 0)}
        description={t.source.restSynced}
        actions={
          run ? (
            <Button size="sm" variant="secondary" onPress={() => onOpenSync(run)}>
              {t.source.seeFiles}
            </Button>
          ) : null
        }
      />
    );
  }

  const last = source.lastSync;
  const draft = draftFrom(source.schedule);
  const next = nextSyncAt(draft.draft);
  const nextCell =
    status === "paused" ? (
      t.common.paused
    ) : status === "reconnect" ? (
      t.source.afterReconnect
    ) : draft.draft.freq === "manual" && !draft.custom ? (
      t.source.whenSyncNow
    ) : next && !draft.custom ? (
      <>
        {relFuture(next)} <span className="muted">· {fmtDateTime(next)}</span>
      </>
    ) : (
      "—"
    );

  return (
    <section className="drawer__section">
      {top || issues ? (
        <div className="stack gap-8 mb-16">
          {top}
          {issues}
        </div>
      ) : null}
      <KeyValue
        pairs={[
          [t.common.status, <SourceStatusChip key="s" source={source} syncs={byName} />],
          [
            t.source.lastSync,
            last && last.state !== "RUNNING" ? (
              <>
                {rel(last.endTime)} · <span className={last.state === "FAILED" ? "text-danger" : last.failedCount ? "text-warning" : undefined}>{lastSyncText(source)}</span>
              </>
            ) : last ? (
              t.common.syncing
            ) : (
              t.common.never
            ),
          ],
          [t.source.nextSync, nextCell],
          [
            t.common.collection,
            <div key="c" className="row gap-8 src-min">
              <CollectionLink name={source.targetCollection} label={collectionName} />
              {documents != null ? <span className="t-sm muted none">{plural(documents, "document")}</span> : null}
            </div>,
          ],
          [
            t.common.account,
            <div key="a" className="row gap-8 wrap">
              {connection ? (
                <>
                  <span className="truncate" translate="no">
                    {accountLabel(connection)}
                  </span>
                  {accountStatus(connection) !== "connected" ? <StatusChip kind="account" value={accountStatus(connection)} /> : null}
                </>
              ) : (
                <span className="muted">{t.source.none}</span>
              )}
            </div>,
          ],
        ]}
      />
      <ReviewLine source={source} />
    </section>
  );
}

/** Synced files from this source that wait for a reviewer (review-first policy). */
function ReviewLine({ source }: { source: Source }) {
  const { can } = useWorkspace();
  const t = useMessages(ingestionText);
  const inReview = source.inReviewCount ?? 0;
  if (!inReview) return null;
  return (
    <div className="row gap-8 wrap mt-12">
      <span className="t-sm muted">{t.source.inReview(inReview)}</span>
      {can("contributions.review") ? (
        <LinkButton href="/studio?tab=documents&view=review" icon={ArrowUpRightIcon}>
          {t.source.openReview}
        </LinkButton>
      ) : null}
    </div>
  );
}

function PolicyForm({ source, manage, actions }: { source: Source; manage: boolean; actions: SourceActions }) {
  const t = useMessages(ingestionText);
  const current = policyOf(source);
  if (!manage) {
    const meta = t.policy[POLICY[current].css];
    const Icon = POLICY[current].icon;
    return (
      <>
        <div className="row gap-8">
          <Icon className="i i-sm muted" aria-hidden />
          <span className="medium">{meta.label}</span>
        </div>
        <p className="description mt-4">{meta.desc}</p>
      </>
    );
  }
  return (
    <>
      <ChoiceGroup label={t.policy.label} value={current} options={policyChoices(t)} onChange={(v) => void actions.setPolicy(source, v)} />
      <p className="description mt-8">{t.policy.appliesNext}</p>
    </>
  );
}

function ScheduleForm({ source, actions }: { source: Source; actions: SourceActions }) {
  const t = useMessages(ingestionText);
  const saved = draftFrom(source.schedule);
  const [form, setForm] = useState<ScheduleDraft>(saved.draft);
  const [saving, setSaving] = useState(false);
  const next = nextSyncAt(form);
  const dirty = draftDirty(form, saved.draft) || (saved.custom && form.freq !== "manual");
  const hint = form.freq === "manual" ? t.schedule.manualHint : next ? t.schedule.nextHint({ when: relFuture(next), zone: tzShort(form.tz) }) : "";
  return (
    <div className="stack gap-12">
      {saved.custom ? <p className="description">{t.schedule.customNote}</p> : null}
      <ScheduleFields label={t.schedule.frequency} draft={form} onChange={setForm} />
      <div className="row between gap-12">
        <span className="description">{hint}</span>
        <Button
          variant="secondary"
          size="sm"
          isDisabled={!dirty}
          isPending={saving}
          onPress={async () => {
            setSaving(true);
            await actions.saveSchedule(source, form);
            setSaving(false);
          }}
        >
          {t.schedule.save}
        </Button>
      </div>
    </div>
  );
}

function RecentSyncs({ source, syncs, isPending, onOpenSync }: { source: Source; syncs: readonly Sync[] | undefined; isPending: boolean; onOpenSync: (sync: Sync) => void }) {
  const t = useMessages(ingestionText);
  const router = useRouter();
  const list = syncs ?? [];
  return (
    <SheetSection
      title={t.source.recent}
      actions={
        list.length ? (
          <Button variant="ghost" size="sm" onPress={() => router.push(historyHref(source.name))}>
            {t.source.viewAll}
          </Button>
        ) : null
      }
    >
      {isPending ? (
        <SkeletonRows rows={2} />
      ) : list.length ? (
        <List>
          {list.map((sync) => (
            <ListItem
              key={sync.name}
              title={fmtDateTime(sync.startTime)}
              description={syncDeltaText(sync)}
              actions={<StatusChip kind="run" value={syncStatus(sync)} />}
              onPress={() => onOpenSync(sync)}
            />
          ))}
        </List>
      ) : (
        <p className="muted">{t.source.noSyncs}</p>
      )}
    </SheetSection>
  );
}
