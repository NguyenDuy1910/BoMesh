"use client";

import { Button, Checkbox, Description, FieldError, Input, Label, ListBox, Select, TextField } from "@heroui/react";
import { useState } from "react";

import { AdminHeader } from "@/components/admin";
import {
  Callout,
  ClearFilters,
  DataTable,
  EmptyState,
  ErrorState,
  FilterButton,
  FormSection,
  ItemIcon,
  KeyValue,
  List,
  ListItem,
  NoMatches,
  Page,
  Pager,
  SaveBar,
  SearchInput,
  Section,
  SkeletonRows,
  StatusChip,
  SwitchRow,
  Tip,
  toast,
  WorkspaceMark,
} from "@/components/ui";
import {
  AlertCircleIcon,
  CheckCircleIcon,
  DatabaseIcon,
  FileTextIcon,
  ListIcon,
  PauseIcon,
  PlayIcon,
  RetryIcon,
} from "@/components/ui/icons";
import { platformText } from "@/i18n/messages/platform";
import { platformOpsText } from "@/i18n/messages/platform-ops";
import { errorMessage } from "@/lib/api/client";
import { fmtDate, fmtDateTime, fmtDuration, fmtNum, plural, rel } from "@/lib/format";
import { SEARCH_PAUSE_MS, useDebounced } from "@/lib/debounce";
import { useMessages } from "@/lib/i18n";
import { indexingSections, sectionTitle, useSection } from "@/lib/navigation";
import { cancelIngestionRun } from "@/modules/curation/api";

import { pauseIngestion, resumeIngestion, retryFailed, updateIngestionPolicy, type IngestionPolicy, type IngestionTask, type Workspace } from "../api";
import {
  buildIndexing,
  DEGRADED_FAILURE_RATE,
  ERROR_CLASSES,
  errorClassOf,
  FILE_TYPE_GROUPS,
  fmtRate,
  JOB_STATUS,
  jobStatus,
  lastSegment,
  MAX_FILE_MB,
  policyDirty,
  policyErrors,
  policyForm,
  policyPatch,
  RETENTION_DAYS,
  sortIndexing,
  taskDuration,
  userName,
  workspaceIdOf,
  type ErrorClass,
  type IndexStatus,
  type JobStatus,
  type PolicyForm,
  type WorkspaceIndexing,
} from "../model";
import {
  pk,
  useIngestionPolicy,
  useIngestionSummaries,
  useInvalidatePlatform,
  useIsPlatformAdmin,
  useLastPolicyChange,
  usePlatformUser,
  usePlatformWorkspaces,
  useTask,
  useTaskPages,
} from "../queries";
import { PlatformDrawer, useUrlState, type UrlState } from "./shared";

const JOBS_PAGE = 12;
/** Latest jobs listed in the workspace drawer. */
const RECENT_JOBS = 6;

function WsName({ workspace }: { workspace?: Workspace }) {
  const p = useMessages(platformText);
  if (!workspace) return <span className="muted">{p.shared.removedWorkspace}</span>;
  return (
    <span className="row gap-8 pix-min">
      <WorkspaceMark name={workspace.displayName ?? ""} logo={workspace.logoUri} size={20} />
      <span className="truncate" translate="no">
        {workspace.displayName}
      </span>
    </span>
  );
}

/** Chip look of each indexing status (labels: `platformOpsText.indexing.status`). */
const WS_CHIP: Record<IndexStatus, { tone: "success" | "warning" | "default"; variant: "tertiary" | "soft" }> = {
  healthy: { tone: "success", variant: "tertiary" },
  degraded: { tone: "warning", variant: "soft" },
  paused: { tone: "default", variant: "soft" },
};

function IndexChip({ status }: { status: IndexStatus }) {
  const t = useMessages(platformOpsText).indexing;
  const c = WS_CHIP[status];
  return status === "paused" ? (
    <StatusChip label={t.status[status]} tone={c.tone} variant={c.variant} icon={PauseIcon} dot={false} size="sm" />
  ) : (
    <StatusChip label={t.status[status]} tone={c.tone} variant={c.variant} size="sm" />
  );
}

function JobChip({ task, paused }: { task: IngestionTask; paused: boolean }) {
  const p = useMessages(platformText);
  const t = useMessages(platformOpsText).indexing;
  const st = jobStatus(task, paused);
  if (st === "failed") {
    const e = p.errorClasses[errorClassOf(task.errorClass)];
    return <StatusChip label={e.label} tone="danger" icon={AlertCircleIcon} tooltip={e.hint} size="sm" />;
  }
  return (
    <StatusChip
      label={p.jobStatus[st]}
      tone={JOB_STATUS[st].tone}
      variant={st === "done" ? "tertiary" : "soft"}
      dot={st !== "held"}
      live={st === "running"}
      tooltip={st === "held" ? t.heldTip : undefined}
      size="sm"
    />
  );
}

/** The job's short ID (task IDs are item IDs: long and opaque). */
const jobId = (task: IngestionTask) => lastSegment(task.name).slice(0, 8);

/** Running time so far, or the finished duration; null when there is nothing to show. */
function jobDuration(task: IngestionTask): number | null {
  if (task.state === "RUNNING" && task.startTime) return Date.now() - Date.parse(task.startTime);
  return task.state === "QUEUED" ? null : taskDuration(task);
}

/**
 * Pausing holds new work but deletes nothing (published documents stay searchable): at once, with Undo; resuming
 * likewise. Retrying starts a run over the workspace's failed documents; Undo cancels that run.
 */
function useIndexingActions() {
  const t = useMessages(platformOpsText).indexing;
  const invalidate = useInvalidatePlatform();
  const refresh = () => invalidate(pk.workspaces, pk.indexing, pk.tasks);
  const undoWith = (work: () => Promise<unknown>) => () =>
    void work()
      .then(refresh)
      .catch((error: unknown) => toast(errorMessage(error), { tone: "danger" }));

  const togglePause = async (w: Workspace) => {
    const pause = w.ingestionState !== "PAUSED";
    try {
      const updated = await (pause ? pauseIngestion(w) : resumeIngestion(w));
      await refresh();
      toast(pause ? t.paused(w.displayName ?? "") : t.resumed(w.displayName ?? ""), {
        undo: undoWith(() => (pause ? resumeIngestion(updated) : pauseIngestion(updated))),
      });
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    }
  };

  const retry = async (w: Workspace, row: WorkspaceIndexing | undefined) => {
    const n = row?.retryable ?? 0;
    const skipped = (row?.failed ?? 0) - n;
    if (!n) {
      toast(skipped ? t.noneRetryable(skipped) : t.noFailedToRetry, { tone: "accent" });
      return;
    }
    try {
      const run = await retryFailed(lastSegment(w.name));
      await refresh();
      toast(t.retrying({ count: run.counts?.totalCount ?? n, held: w.ingestionState === "PAUSED", skipped }), { undo: undoWith(() => cancelIngestionRun(run.name ?? "")) });
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    }
  };

  return { togglePause, retry };
}

/** Open the Jobs section with these filters (preview `showJobs`). */
function showJobs(url: UrlState, f: { ws?: string; status?: string; err?: string }) {
  url.set({ tab: "jobs", open: null, job: null, q: null, page: null, ws: f.ws ?? null, status: f.status ?? null, err: f.err ?? null });
}

/* ── By workspace ── */

function WorkspacesSection({ rows, byId, url }: { rows: readonly WorkspaceIndexing[]; byId: Map<string, Workspace>; url: UrlState }) {
  const p = useMessages(platformText);
  const t = useMessages(platformOpsText).indexing;
  const actions = useIndexingActions();
  const isAdmin = useIsPlatformAdmin();
  const failed = new Map<ErrorClass, { count: number; workspaces: number }>();
  for (const r of rows) {
    for (const e of r.errors) {
      const cur = failed.get(e.errorClass) ?? { count: 0, workspaces: 0 };
      failed.set(e.errorClass, { count: cur.count + e.count, workspaces: cur.workspaces + 1 });
    }
  }
  const errorList = (Object.keys(ERROR_CLASSES) as ErrorClass[]).filter((k) => failed.has(k)).sort((a, b) => (failed.get(b)?.count ?? 0) - (failed.get(a)?.count ?? 0));

  return (
    <>
      <DataTable
        label={t.byWorkspace}
        rows={sortIndexing(rows)}
        getRowId={(r) => r.workspaceId}
        onRowAction={(r) => url.set({ open: r.workspaceId })}
        columns={[
          { id: "name", header: p.shared.workspace, primary: true, cell: (r) => <WsName workspace={byId.get(r.workspaceId)} /> },
          { id: "status", header: p.shared.status, cell: (r) => <IndexChip status={r.status} /> },
          { id: "queue", header: t.queue, align: "end", mobileLabel: t.queue, cell: (r) => <span className="num">{fmtNum(r.queue)}</span> },
          {
            id: "fail",
            header: t.failureRate,
            align: "end",
            mobileLabel: t.failureRate,
            cell: (r) => <span className={`num ${r.failureRate >= DEGRADED_FAILURE_RATE ? "text-warning medium" : ""}`}>{fmtRate(r.failureRate)}</span>,
          },
        ]}
        // Paused is the exceptional state, so Resume stays one click away; Pause lives in the row menu.
        rowActionLead={(r) => {
          const w = byId.get(r.workspaceId);
          return w && r.paused && isAdmin ? (
            <Button size="sm" variant="tertiary" onPress={() => void actions.togglePause(w)}>
              <PlayIcon className="i" aria-hidden />
              {t.resume}
            </Button>
          ) : null;
        }}
        rowActions={(r) => {
          const w = byId.get(r.workspaceId);
          if (!w) return [];
          return [
            ...(isAdmin
              ? [{ id: "retry", label: r.retryable ? t.retryCount(r.retryable) : t.retryFailed, icon: RetryIcon, isDisabled: !r.retryable, onAction: () => void actions.retry(w, r) }]
              : []),
            { id: "jobs", label: t.showJobs, icon: ListIcon, onAction: () => showJobs(url, { ws: r.workspaceId }) },
            ...(isAdmin ? [{ id: "pause", label: r.paused ? t.resumeIndexing : t.pauseIndexing, icon: r.paused ? PlayIcon : PauseIcon, onAction: () => void actions.togglePause(w) }] : []),
          ];
        }}
      />
      <Section title={t.errors} description={t.errorsDescription}>
        {errorList.length ? (
          <List className="pix-errs">
            {errorList.map((k) => {
              const e = p.errorClasses[k];
              const agg = failed.get(k) ?? { count: 0, workspaces: 0 };
              return (
                <ListItem
                  key={k}
                  lead={<ItemIcon icon={AlertCircleIcon} tone={ERROR_CLASSES[k].retry ? "warning" : "danger"} size="sm" />}
                  title={e.label}
                  titleExtra={<span className="num muted"> · {fmtNum(agg.count)}</span>}
                  description={
                    <>
                      {e.hint} <span className="muted">{t.errorsIn(agg.workspaces)}</span>
                    </>
                  }
                  actions={
                    <Button variant="ghost" size="sm" onPress={() => showJobs(url, { err: k, status: "failed" })}>
                      {t.showJobs}
                    </Button>
                  }
                />
              );
            })}
          </List>
        ) : (
          <EmptyState icon={CheckCircleIcon} tone="success" title={t.noFailedTitle} compact boxed />
        )}
      </Section>
    </>
  );
}

/* ── Jobs ── */

/** The server filter for a Jobs status (paused workspaces hold queued and running jobs). */
const STATUS_FILTER: Record<JobStatus, string> = {
  queued: "state = QUEUED",
  running: "state = RUNNING",
  held: "(state = QUEUED OR state = RUNNING)",
  done: "state = SUCCEEDED",
  failed: "state = FAILED",
  cancelled: "state = CANCELLED",
};

function JobsSection({ byId, url }: { byId: Map<string, Workspace>; url: UrlState }) {
  const p = useMessages(platformText);
  const t = useMessages(platformOpsText).indexing;
  const isPaused = (task: IngestionTask) => byId.get(workspaceIdOf(task.name))?.ingestionState === "PAUSED";
  const q = url.get("q");
  const ws = url.get("ws");
  const status = url.get("status");
  const err = url.get("err");
  const needle = useDebounced(q.trim(), SEARCH_PAUSE_MS);
  const filter = [
    status && STATUS_FILTER[status as JobStatus],
    err && `state = FAILED AND errorClass = ${JSON.stringify(err)}`,
    needle && `name = ${JSON.stringify(`*${needle}*`)}`,
  ]
    .filter(Boolean)
    .join(" AND ");
  const tasks = useTaskPages({ workspace: ws, filter }, JOBS_PAGE);
  const rows = tasks.data?.tasks ?? [];
  const wsOptions = [...byId.entries()].map(([id, w]) => ({ value: id, label: w.displayName ?? "" }));

  return (
    <>
      <div className="toolbar">
        <SearchInput value={q} onChange={(v) => url.set({ q: v, page: null })} placeholder={t.searchJobs} />
        <FilterButton label={p.shared.workspace} value={ws} onChange={(v) => url.set({ ws: v, page: null })} options={wsOptions} />
        <FilterButton
          label={p.shared.status}
          value={status}
          onChange={(v) => url.set({ status: v, page: null })}
          options={(Object.keys(JOB_STATUS) as JobStatus[]).map((k) => ({ value: k, label: p.jobStatus[k] }))}
        />
        <FilterButton
          label={t.error}
          value={err}
          onChange={(v) => url.set({ err: v, page: null })}
          options={(Object.keys(ERROR_CLASSES) as ErrorClass[]).map((k) => ({ value: k, label: p.errorClasses[k].label }))}
        />
        <ClearFilters isActive={Boolean(ws || status || err)} onClear={() => url.set({ ws: null, status: null, err: null, page: null })} />
      </div>
      <p className="t-sm muted pix-note">{t.metadataNote}</p>
      {tasks.isError && !tasks.data ? (
        <ErrorState error={tasks.error} onRetry={tasks.refetch} />
      ) : tasks.isPending ? (
        <SkeletonRows rows={6} />
      ) : rows.length ? (
        <DataTable
          label={t.recentJobs}
          rows={rows}
          getRowId={(task) => task.name ?? ""}
          onRowAction={(task) => url.set({ job: task.name ?? null })}
          columns={[
            {
              id: "job",
              header: t.job,
              primary: true,
              cell: (task) => {
                const ms = jobDuration(task);
                const sub = [task.phase ? p.phases[task.phase] : "", ms === null ? "" : fmtDuration(ms)].filter(Boolean).join(" · ");
                return (
                  <div className="row gap-12">
                    <ItemIcon icon={FileTextIcon} size="sm" />
                    <div className="stack">
                      <span className="mono pix-job" title={lastSegment(task.name)}>
                        {jobId(task)}
                      </span>
                      {sub ? <span className="cell-sub num">{sub}</span> : null}
                    </div>
                  </div>
                );
              },
            },
            { id: "ws", header: p.shared.workspace, cell: (task) => <WsName workspace={byId.get(workspaceIdOf(task.name))} /> },
            { id: "status", header: p.shared.status, cell: (task) => <JobChip task={task} paused={isPaused(task)} /> },
            {
              id: "when",
              header: p.shared.when,
              align: "end",
              className: "pix-nowrap",
              cell: (task) => (
                <Tip content={fmtDateTime(task.createTime)}>
                  <span className="muted num">{rel(task.createTime)}</span>
                </Tip>
              ),
            },
          ]}
          footer={<Pager page={tasks.page} pageSize={JOBS_PAGE} total={tasks.total} pageCount={rows.length} hasNext={tasks.hasNext} onPageChange={tasks.setPage} />}
        />
      ) : (
        <NoMatches what={t.noMatches} onClear={() => url.set({ q: null, ws: null, status: null, err: null, page: null })} />
      )}
    </>
  );
}

/* ── Policies ── */

function PolicySection({ policy, isAdmin }: { policy: IngestionPolicy; isAdmin: boolean }) {
  const p = useMessages(platformText);
  const t = useMessages(platformOpsText).indexing;
  const invalidate = useInvalidatePlatform();
  const saved = policyForm(policy);
  const [form, setForm] = useState<PolicyForm>(saved);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const errors = tried ? policyErrors(form) : {};
  const dirty = policyDirty(form, saved);
  const patch = (next: Partial<PolicyForm>) => setForm((f) => ({ ...f, ...next }));
  const lastChange = useLastPolicyChange();
  const changer = usePlatformUser(lastChange.data?.actor ? lastSegment(lastChange.data.actor) : null).data;

  const save = async () => {
    setTried(true);
    const e = policyErrors(form);
    if (Object.keys(e).length) {
      document.querySelector<HTMLInputElement>(e.types ? ".pix-types input" : "#pix-maxmb")?.focus();
      return;
    }
    setBusy(true);
    const before = policy;
    try {
      const updated = await updateIngestionPolicy(policyPatch(form, policy));
      await invalidate(pk.policy);
      setTried(false);
      toast(t.policySaved, {
        undo: () =>
          void updateIngestionPolicy({ ...policyPatch(policyForm(before), updated), allowedMimeTypes: before.allowedMimeTypes })
            .then(() => invalidate(pk.policy))
            .catch((error: unknown) => toast(errorMessage(error), { tone: "danger" })),
      });
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  const n = Object.keys(errors).length;
  const retention = RETENTION_DAYS.map((days) => ({ value: days as string, label: p.periods[days] }));
  return (
    <section className="pix-policy" id="pix-policies" aria-label={t.policies}>
      <p className="t-sm muted pix-policy__note">
        <span>{t.appliesEverywhere}</span>
        {lastChange.data ? (
          <span>
            {changer
              ? t.lastChangedBy({ name: userName(changer), date: fmtDate(lastChange.data.createTime) })
              : t.lastChanged(fmtDate(lastChange.data.createTime))}
          </span>
        ) : null}
      </p>
      <FormSection title={t.fileTypes} description={t.fileTypesDescription}>
        <div className="pix-types" role="group" aria-label={t.allowedTypes}>
          {FILE_TYPE_GROUPS.map((g) => (
            <Checkbox
              key={g.id}
              isSelected={form.types.includes(g.id)}
              isDisabled={!isAdmin}
              onChange={(on) => patch({ types: on ? [...form.types, g.id] : form.types.filter((type) => type !== g.id) })}
            >
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                {p.fileTypes[g.id]}
              </Checkbox.Content>
            </Checkbox>
          ))}
        </div>
        {errors.types ? (
          <div className="field-error" role="alert">
            <AlertCircleIcon className="i" aria-hidden />
            <span>{errors.types}</span>
          </div>
        ) : null}
      </FormSection>
      <FormSection title={t.size}>
        <TextField value={form.maxMb} onChange={(v) => patch({ maxMb: v })} isInvalid={Boolean(errors.maxMb)} isDisabled={!isAdmin} type="number">
          <Label>{t.maxSize}</Label>
          <div className="pix-size">
            <Input id="pix-maxmb" min={1} max={MAX_FILE_MB} step={1} inputMode="numeric" />
            <span className="t-sm muted">MB</span>
          </div>
          {errors.maxMb ? null : <Description>{t.tooLarge}</Description>}
          <FieldError>{errors.maxMb}</FieldError>
        </TextField>
      </FormSection>
      <FormSection title={t.reading}>
        <SwitchRow title={t.ocr} description={t.ocrDescription} isSelected={form.ocr} isDisabled={!isAdmin} onChange={(on) => patch({ ocr: on })} />
        <SwitchRow title={t.sheets} description={t.sheetsDescription} isSelected={form.sheets} isDisabled={!isAdmin} onChange={(on) => patch({ sheets: on })} />
      </FormSection>
      <FormSection title={t.review}>
        <SwitchRow title={t.reviewUploads} description={t.reviewUploadsDescription} isSelected isDisabled onChange={() => undefined} />
      </FormSection>
      <FormSection title={t.retention}>
        <Select fullWidth value={form.retention} isDisabled={!isAdmin} onChange={(key) => key && patch({ retention: String(key) })}>
          <Label>{t.deleteDeclined}</Label>
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Description>{t.retentionDescription}</Description>
          <Select.Popover>
            <ListBox>
              {(retention.some((o) => o.value === form.retention) ? retention : [...retention, { value: form.retention, label: plural(Number(form.retention), "day") }]).map((o) => (
                <ListBox.Item key={o.value} id={o.value} textValue={o.label}>
                  {o.label}
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
      </FormSection>
      <SaveBar
        isDirty={dirty}
        isSaving={busy}
        onSave={() => void save()}
        onDiscard={() => {
          setForm(saved);
          setTried(false);
        }}
        message={t.unsaved(tried ? n : 0)}
      />
    </section>
  );
}

/* ── Drawers ── */

/** Preview `DR['pix-ws']`: one workspace's indexing health, errors and recent jobs; pause/resume and retry. */
function WorkspaceIndexDrawer({ workspace, row, url }: { workspace: Workspace | undefined; row: WorkspaceIndexing | undefined; url: UrlState }) {
  const p = useMessages(platformText);
  const t = useMessages(platformOpsText).indexing;
  const actions = useIndexingActions();
  const isAdmin = useIsPlatformAdmin();
  const tasks = useTaskPages({ workspace: row?.workspaceId ?? "", filter: "" }, RECENT_JOBS, !!row);
  const close = () => url.set({ open: null });
  if (!workspace || !row) {
    return (
      <PlatformDrawer isOpen onClose={close} title={t.workspaceNotFound} footer={<Button onPress={close}>{p.shared.close}</Button>}>
        <EmptyState icon={DatabaseIcon} title={t.workspaceGone} compact />
      </PlatformDrawer>
    );
  }
  const recent = tasks.data?.tasks ?? [];
  return (
    <PlatformDrawer
      isOpen
      onClose={close}
      lead={<WorkspaceMark name={workspace.displayName ?? ""} logo={workspace.logoUri} size={36} />}
      title={<span translate="no">{workspace.displayName}</span>}
      description={t.metadataOnly}
      footer={
        isAdmin ? (
          <>
            <Button variant="tertiary" onPress={() => void actions.togglePause(workspace)}>
              {row.paused ? <PlayIcon className="i" aria-hidden /> : <PauseIcon className="i" aria-hidden />}
              {row.paused ? t.resumeIndexing : t.pauseIndexing}
            </Button>
            {/* Retry shows only when something failed; disabled (with the reason) when none of the failures can be retried. */}
            {row.failed ? (
              <Tip content={row.retryable ? "" : t.needsReplace}>
                <span>
                  <Button variant="primary" isDisabled={!row.retryable} onPress={() => void actions.retry(workspace, row)}>
                    <RetryIcon className="i" aria-hidden />
                    {row.retryable ? t.retryCount(row.retryable) : t.retryFailed}
                  </Button>
                </span>
              </Tip>
            ) : null}
          </>
        ) : null
      }
    >
      <section className="drawer__section">
        {row.paused ? (
          <div className="mb-16">
            <Callout icon={PauseIcon} title={t.pausedTitle} description={t.pausedDescription} />
          </div>
        ) : null}
        <KeyValue
          pairs={[
            [p.shared.status, <IndexChip key="s" status={row.status} />],
            [t.queue, <span key="q" className="num">{plural(row.queue, "job")}</span>],
            [t.published24, <span key="p" className="num">{fmtNum(row.published24)}</span>],
            [t.failureRate, <span key="f" className={`num ${row.failureRate >= DEGRADED_FAILURE_RATE ? "text-warning medium" : ""}`}>{fmtRate(row.failureRate)}</span>],
            [t.medianTime, row.medianMs ? fmtDuration(row.medianMs) : "—"],
          ]}
        />
      </section>
      <section className="drawer__section">
        <h3 className="drawer__section-title">{t.errors24}</h3>
        {row.errors.length ? (
          <List>
            {row.errors.map((e) => (
              <ListItem
                key={e.errorClass}
                lead={<ItemIcon icon={AlertCircleIcon} tone={ERROR_CLASSES[e.errorClass].retry ? "warning" : "danger"} size="sm" />}
                title={p.errorClasses[e.errorClass].label}
                description={p.errorClasses[e.errorClass].hint}
                meta={<span className="num medium">{fmtNum(e.count)}</span>}
              />
            ))}
          </List>
        ) : (
          <p className="t-sm muted">{t.noFailed24}</p>
        )}
      </section>
      <section className="drawer__section">
        <div className="row between gap-8">
          <h3 className="drawer__section-title">{t.recentJobs}</h3>
          <Button variant="ghost" size="sm" onPress={() => showJobs(url, { ws: row.workspaceId })}>
            {t.showAll}
          </Button>
        </div>
        {recent.length ? (
          <List>
            {recent.map((task) => (
              <ListItem
                key={task.name}
                lead={<ItemIcon icon={FileTextIcon} size="sm" />}
                title={<span className="mono">{jobId(task)}</span>}
                label={t.jobLabel(lastSegment(task.name))}
                description={`${task.phase ? p.phases[task.phase] : "—"} · ${rel(task.createTime)}`}
                actions={<JobChip task={task} paused={row.paused} />}
                onPress={() => url.set({ job: task.name ?? null })}
              />
            ))}
          </List>
        ) : (
          <p className="t-sm muted">{t.noJobs}</p>
        )}
      </section>
    </PlatformDrawer>
  );
}

/** Preview `DR['pix-job']`: one job, metadata only; the workspace is one link away. */
function JobDrawer({ task, workspace, url }: { task: IngestionTask | undefined; workspace: Workspace | undefined; url: UrlState }) {
  const p = useMessages(platformText);
  const t = useMessages(platformOpsText).indexing;
  const close = () => url.set({ job: null });
  if (!task) {
    return (
      <PlatformDrawer isOpen onClose={close} title={t.jobNotFound}>
        <EmptyState icon={DatabaseIcon} title={t.jobGone} compact />
      </PlatformDrawer>
    );
  }
  const paused = workspace?.ingestionState === "PAUSED";
  const st = jobStatus(task, paused);
  const errorClass = errorClassOf(task.errorClass);
  const e = p.errorClasses[errorClass];
  const ms = jobDuration(task);
  return (
    <PlatformDrawer isOpen onClose={close} lead={<ItemIcon icon={FileTextIcon} />} title={<span className="mono">{jobId(task)}</span>} description={t.metadataOnly}>
      {st === "failed" ? (
        <section className="drawer__section">
          <Callout tone={ERROR_CLASSES[errorClass].retry ? "warning" : "danger"} icon={AlertCircleIcon} title={e.label} description={e.hint} />
        </section>
      ) : st === "held" ? (
        <section className="drawer__section">
          <Callout icon={PauseIcon} title={t.heldTitle} description={t.heldDescription} />
        </section>
      ) : null}
      <section className="drawer__section">
        <KeyValue
          pairs={[
            [p.shared.status, <JobChip key="s" task={task} paused={paused} />],
            [
              p.shared.workspace,
              workspace ? (
                <button key="w" type="button" className="link-button pf-link" onClick={() => url.set({ job: null, open: lastSegment(workspace.name) })}>
                  {workspace.displayName}
                </button>
              ) : (
                <span key="w" className="muted">
                  {p.shared.removedWorkspace}
                </span>
              ),
            ],
            [t.stage, task.phase ? p.phases[task.phase] : "—"],
            [t.duration, ms === null ? "—" : fmtDuration(ms)],
            [t.started, fmtDateTime(task.startTime ?? task.createTime)],
            [t.jobId, <span key="id" className="mono t-sm">{lastSegment(task.name)}</span>],
          ]}
        />
      </section>
    </PlatformDrawer>
  );
}

/* ── Page ── */

/** Preview `P.pIndexing`: indexing health across workspaces without content access; sections are sidebar sub-rows. */
export function IndexingPage() {
  const url = useUrlState();
  const tab = useSection(indexingSections, "workspaces");
  const m = useMessages();
  const p = useMessages(platformText);
  const t = useMessages(platformOpsText).indexing;
  const isAdmin = useIsPlatformAdmin();
  const workspaces = usePlatformWorkspaces();
  const summaries = useIngestionSummaries();
  const job = url.get("job");
  const jobTask = useTask(job || null);
  const policy = useIngestionPolicy();

  const byId = new Map((workspaces.data ?? []).map((w) => [lastSegment(w.name), w]));
  const rows = workspaces.data && summaries.data ? buildIndexing(workspaces.data, summaries.data.now, summaries.data.day) : null;

  /** One sentence: what needs attention right now. */
  const summary = () => {
    if (!rows) return undefined;
    return t.summary({
      attention: rows.filter((r) => r.status !== "healthy").length,
      queued: rows.reduce((a, r) => a + r.queue, 0),
      failed: rows.reduce((a, r) => a + r.failed, 0),
    });
  };

  const body = () => {
    if (tab === "policies") {
      if (policy.data) return <PolicySection key={policy.data.etag} policy={policy.data} isAdmin={isAdmin} />;
      if (policy.isError) return <ErrorState error={policy.error} onRetry={policy.refetch} />;
      return <SkeletonRows rows={6} />;
    }
    const error = workspaces.error ?? summaries.error;
    if (error && !rows) return <ErrorState title={t.loadFailed} error={error} onRetry={() => void Promise.all([workspaces.refetch(), summaries.refetch()])} />;
    if (!rows) return <SkeletonRows rows={8} />;
    if (!rows.length) return <EmptyState icon={DatabaseIcon} title={t.emptyTitle} description={t.emptyDescription} boxed />;
    return tab === "jobs" ? <JobsSection byId={byId} url={url} /> : <WorkspacesSection rows={rows} byId={byId} url={url} />;
  };

  const open = url.get("open");
  return (
    <Page width="admin">
      <AdminHeader title={sectionTitle(indexingSections, tab, m)} meta={tab === "workspaces" ? summary() : undefined} />
      <div className="pix">{body()}</div>
      {open && rows ? <WorkspaceIndexDrawer workspace={byId.get(open)} row={rows.find((r) => r.workspaceId === open)} url={url} /> : null}
      {job && !jobTask.isPending ? <JobDrawer task={jobTask.data} workspace={byId.get(workspaceIdOf(job))} url={url} /> : null}
    </Page>
  );
}
