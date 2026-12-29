"use client";

import { Button, Checkbox, Description, FieldError, Input, InputGroup, Label, TextField } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { AdminHeader } from "@/components/admin";
import { Callout, ChoiceGroup, Disclosure, ErrorState, FormSection, IconButton, Page, SaveBar, SwitchRow, Tip, confirm, dismissConfirm, toast } from "@/components/ui";
import {
  ArchiveIcon,
  BuildingIcon,
  CopyIcon,
  GlobeIcon,
  GraduationIcon,
  type IconComponent,
  LockIcon,
  SettingsIcon,
} from "@/components/ui/icons";
import { LOCALES } from "@/i18n/messages";
import { workspaceSettingsText } from "@/i18n/messages/workspace-settings";
import { errorMessage } from "@/lib/api/client";
import { fmtDate, plural, relInline } from "@/lib/format";
import { useLang, useMessages } from "@/lib/i18n";
import { sectionTitle, settingsSections, useSection } from "@/lib/navigation";
import { LATER_PHASE_MODULES } from "@/lib/modules";
import { isPlatformOperator, useSession } from "@/lib/session";
import { patchWorkspaceContext, useWorkspace, workspaceQueryKey } from "@/lib/workspace";
import { COLLECTIONS_HREF } from "@/modules/knowledge/bases/model";
import { useAllMembersCollections } from "@/modules/knowledge/bases/queries";
import { MapBackgroundSetting } from "@/modules/knowledge/map/MapBackground";
import { spaceType, useSpaces } from "@/modules/spaces";
import { workflowOf } from "@/modules/work/kinds";

import { activateWorkspace, archiveWorkspace, updateSettings, updateWorkspace, type WorkspaceSettings } from "../api";
import {
  MAX_LISTED_COLLECTIONS,
  MAX_NAME,
  MODULE_KEYS,
  TEMPLATES,
  WORKFLOW_KEYS,
  identityDirty,
  identityErrors,
  identityPatch,
  joinLink,
  resetBody,
  setupBody,
  setupChanges,
  setupOf,
  spaceTypeKeys,
  spaceTypesWith,
  templateKey,
  toggled,
  workflowsWith,
  type IdentityDraft,
  type ModuleKey,
  type TemplateKey,
  type Visibility,
  type WorkflowKey,
} from "../model";
import { LogoSetting } from "./LogoSetting";

/** Icon names stored with a space type the workspace adds (the API keeps a Lucide name). */
const SPACE_TYPE_ICONS: Readonly<Record<string, string>> = {
  course: "graduation-cap",
  research: "flask-conical",
  office: "building",
  team: "users",
  project: "route",
};

/** Template marks: the icons the domain uses elsewhere (office building, course cap). */
const TEMPLATE_ICON: Readonly<Record<TemplateKey, typeof BuildingIcon>> = { ENTERPRISE: BuildingIcon, CAMPUS: GraduationIcon };

/**
 * Settings (preview `P.settings`): sections General · Workspace setup are sidebar sub-rows (`?tab=`), each titled by
 * its name. Archiving lives under General › Advanced; the old `?tab=danger` link opens it there.
 */
export function SettingsPage() {
  const params = useSearchParams();
  const { workspace } = useWorkspace();
  const legacyDanger = params.get("tab") === "danger";
  const tab = useSection(settingsSections, "general");
  const m = useMessages();
  return (
    <Page width="admin">
      <AdminHeader title={sectionTitle(settingsSections, tab, m)} />
      {tab === "setup" ? <SetupTab /> : <GeneralTab key={workspace.etag} advancedOpen={legacyDanger} />}
    </Page>
  );
}

/* ── General: name, web address (read-only); Advanced: workspace ID, archive ── */

function GeneralTab({ advancedOpen }: { advancedOpen: boolean }) {
  const qc = useQueryClient();
  const { workspace, id } = useWorkspace();
  const t = useMessages(workspaceSettingsText);
  const current: IdentityDraft = { name: workspace.displayName };
  const [draft, setDraft] = useState<IdentityDraft>(current);
  const [touched, setTouched] = useState<Partial<Record<keyof IdentityDraft, boolean>>>({});
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const errs = identityErrors(draft);
  const show = (k: keyof IdentityDraft) => ((tried || touched[k]) && errs[k]) || "";
  const dirty = identityDirty(draft, current);
  const edit = (k: keyof IdentityDraft, value: string) => {
    setDraft((d) => ({ ...d, [k]: value }));
    setTouched((t) => (t[k] ? t : { ...t, [k]: true }));
  };
  // The web address is chosen when the workspace is created and never changes: shown to read and copy only.
  const host = typeof window === "undefined" ? "bomesh.app" : window.location.host;

  async function save() {
    if (busy || !dirty) return;
    setTried(true);
    if (Object.keys(errs).length) {
      document.getElementById("set-name")?.focus();
      return;
    }
    setBusy(true);
    try {
      const { updateMask, ...body } = identityPatch(draft, current);
      const saved = await updateWorkspace(id, { ...body, etag: workspace.etag }, updateMask);
      toast(t.general.saved);
      patchWorkspaceContext(qc, { workspace: saved });
    } catch (error) {
      setBusy(false);
      toast(errorMessage(error), { tone: "danger" });
    }
  }

  const onEnter = (e: KeyboardEvent) => {
    if (e.key === "Enter") void save();
  };

  return (
    <>
      <ArchiveNotice />
      <div className="set-form">
        <FormSection title={t.general.nameTitle} description={t.general.nameDescription}>
          <TextField value={draft.name} onChange={(v) => edit("name", v)} isInvalid={Boolean(show("name"))} aria-label={t.general.nameTitle} maxLength={MAX_NAME}>
            <Input id="set-name" onKeyDown={onEnter} translate="no" />
            {show("name") ? (
              <FieldError>{show("name")}</FieldError>
            ) : draft.name.length >= MAX_NAME - 10 ? (
              <div className="row end">
                <span className="counter">{`${draft.name.length}/${MAX_NAME}`}</span>
              </div>
            ) : null}
          </TextField>
        </FormSection>
        <LogoSetting />
        <FormSection title={t.general.addressTitle} description={t.general.addressDescription}>
          <TextField value={workspace.code} isReadOnly aria-label={t.general.addressTitle}>
            <InputGroup fullWidth className="set-url">
              <InputGroup.Prefix className="set-url__prefix">{host}/</InputGroup.Prefix>
              <InputGroup.Input id="set-address" spellCheck={false} />
              <InputGroup.Suffix>
                <IconButton
                  icon={CopyIcon}
                  tip={t.general.copyAddress}
                  size="sm"
                  onPress={() =>
                    void navigator.clipboard.writeText(`${window.location.protocol}//${host}/${workspace.code}`).then(
                      () => toast(t.general.addressCopied),
                      () => toast(t.general.addressCopyFailed, { tone: "danger" }),
                    )
                  }
                />
              </InputGroup.Suffix>
            </InputGroup>
          </TextField>
        </FormSection>
        <WhoCanJoin />
      </div>
      <Advanced defaultOpen={advancedOpen} />
      <SaveBar
        isDirty={dirty}
        isSaving={busy}
        onSave={() => void save()}
        onDiscard={() => {
          setDraft(current);
          setTouched({});
          setTried(false);
        }}
      />
    </>
  );
}

/** An archived workspace is status, not an option: it stays above the form (preview `archiveNotice`). */
function ArchiveNotice() {
  const qc = useQueryClient();
  const session = useSession();
  const { workspace, id } = useWorkspace();
  const t = useMessages(workspaceSettingsText);
  const [busy, setBusy] = useState(false);
  if (workspace.state !== "ARCHIVED") return null;
  const since = workspace.updateTime ?? "";
  const restore = async () => {
    setBusy(true);
    try {
      patchWorkspaceContext(qc, { workspace: await activateWorkspace(id) });
      toast(t.archived.restored);
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="set-notice">
      <Callout
        tone="danger"
        title={t.archived.title}
        description={t.archived.description({ name: workspace.displayName, when: relInline(since), until: fmtDate(Date.parse(since) + 30 * 86_400_000) })}
        actions={
          isPlatformOperator(session) ? (
            <Button variant="secondary" size="sm" isPending={busy} onPress={() => void restore()}>
              {t.archived.restore}
            </Button>
          ) : undefined
        }
      />
    </div>
  );
}

/**
 * Who can join (preview `joinHtml`): invited people only, or anyone with an account, who joins by themselves as a member.
 * Each change applies at once through UpdateWorkspace with Undo; going public says what new members get, with the
 * collections open to all members; going private keeps everyone who already joined. Shown to those who may update the workspace.
 */
function WhoCanJoin() {
  const qc = useQueryClient();
  const router = useRouter();
  const { workspace, id, can } = useWorkspace();
  const t = useMessages(workspaceSettingsText);
  const open = useAllMembersCollections();
  const [busy, setBusy] = useState(false);
  const latest = useRef(workspace);
  latest.current = workspace;
  if (!can("workspaces.update")) return null;

  const name = workspace.displayName;
  const current: Visibility = workspace.visibility ?? "PRIVATE";
  const link = typeof window === "undefined" ? "" : joinLink(window.location.origin, workspace.code);

  async function apply(next: Visibility) {
    const previous = latest.current.visibility ?? "PRIVATE";
    setBusy(true);
    try {
      const saved = await updateWorkspace(id, { visibility: next, etag: latest.current.etag }, "visibility");
      patchWorkspaceContext(qc, { workspace: saved });
      toast(next === "PUBLIC" ? t.join.madePublic({ name }) : t.join.madePrivate({ name }), {
        undo: () => {
          void updateWorkspace(id, { visibility: previous, etag: latest.current.etag ?? saved.etag }, "visibility").then(
            (restored) => {
              patchWorkspaceContext(qc, { workspace: restored });
              toast(t.changeUndone, { tone: "accent" });
            },
            (error: unknown) => toast(errorMessage(error), { tone: "danger" }),
          );
        },
      });
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  async function choose(next: Visibility) {
    if (busy || next === current) return;
    const reviewCollections = () => {
      dismissConfirm();
      router.push(`${COLLECTIONS_HREF}&access=workspace`);
    };
    const ok = await confirm(
      next === "PUBLIC"
        ? {
            title: t.join.publicTitle({ name }),
            tone: "accent",
            confirmLabel: t.join.publicConfirm,
            description: (
              <>
                <span>{t.join.publicAnyone}</span>{" "}
                <span>{t.join.publicReads(open.length)}</span>
                {open.length && open.length <= MAX_LISTED_COLLECTIONS ? (
                  <span className="set-vis-names" translate="no">
                    {open.map((c) => c.displayName).join(" · ")}
                  </span>
                ) : null}
                <span className="set-vis-review">
                  <span>{t.join.publicReview}</span>{" "}
                  <button type="button" className="link link-button" onClick={reviewCollections}>
                    {t.join.reviewCollections}
                  </button>
                </span>
              </>
            ),
          }
        : {
            title: t.join.privateTitle({ name }),
            tone: "accent",
            confirmLabel: t.join.privateConfirm,
            description: (
              <>
                <span>{t.join.privateNoNew}</span> <span>{t.join.privateStay}</span>
              </>
            ),
          },
    );
    if (ok) await apply(next);
  }

  return (
    <FormSection title={t.join.title} description={t.join.description}>
      <div className="set-join">
        <ChoiceGroup<Visibility>
          label={t.join.title}
          name="set-vis"
          columns={2}
          value={current}
          isDisabled={busy}
          onChange={(next) => void choose(next)}
          options={[
            { value: "PRIVATE", title: t.join.invited, description: t.join.invitedDescription, icon: LockIcon },
            { value: "PUBLIC", title: t.join.anyone, description: t.join.anyoneDescription, icon: GlobeIcon },
          ]}
        />
        {current === "PUBLIC" ? (
          <TextField value={link} isReadOnly aria-label={t.join.link}>
            <Label>{t.join.link}</Label>
            <InputGroup fullWidth className="set-id">
              <InputGroup.Input className="mono" />
              <InputGroup.Suffix>
                <IconButton
                  icon={CopyIcon}
                  tip={t.join.copyLink}
                  size="sm"
                  onPress={() =>
                    void navigator.clipboard.writeText(link).then(
                      () => toast(t.join.linkCopied),
                      () => toast(t.join.linkCopyFailed, { tone: "danger" }),
                    )
                  }
                />
              </InputGroup.Suffix>
            </InputGroup>
            <Description>{t.join.linkHint}</Description>
          </TextField>
        ) : null}
      </div>
    </FormSection>
  );
}

/** Rare and administrative: the workspace ID and archiving, behind one disclosure (preview `advancedHtml`). */
function Advanced({ defaultOpen }: { defaultOpen: boolean }) {
  const qc = useQueryClient();
  const { workspace, id, can } = useWorkspace();
  const t = useMessages(workspaceSettingsText);
  const [busy, setBusy] = useState(false);
  const canArchive = can("workspaces.archive") && workspace.state !== "ARCHIVED";

  async function archive() {
    const ok = await confirm({
      title: t.advanced.archiveTitle({ name: workspace.displayName }),
      description: t.advanced.archiveDescription,
      confirmLabel: t.advanced.archive,
      tone: "danger",
      typed: workspace.code,
    });
    if (!ok) return;
    setBusy(true);
    try {
      patchWorkspaceContext(qc, { workspace: await archiveWorkspace(id, workspace.code, workspace.etag) });
      toast(t.advanced.archivedToast, { tone: "accent" });
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="set-advanced">
      <Disclosure icon={SettingsIcon} title={t.advanced.title} summary={canArchive ? t.advanced.summaryWithArchive : t.advanced.summary} defaultOpen={defaultOpen}>
        <TextField value={id} isReadOnly aria-label={t.advanced.id}>
          <Label>{t.advanced.id}</Label>
          <InputGroup fullWidth className="set-id">
            <InputGroup.Input className="mono" />
            <InputGroup.Suffix>
              <IconButton
                icon={CopyIcon}
                tip={t.advanced.copyId}
                size="sm"
                onPress={() =>
                  void navigator.clipboard.writeText(id).then(
                    () => toast(t.advanced.idCopied),
                    () => toast(t.advanced.idCopyFailed, { tone: "danger" }),
                  )
                }
              />
            </InputGroup.Suffix>
          </InputGroup>
          <Description>{t.advanced.idHint}</Description>
        </TextField>
        {canArchive ? (
          <div className="set-archive">
            <p className="grow t-sm muted">{t.advanced.archiveText({ name: workspace.displayName })}</p>
            <Button variant="danger-soft" size="sm" isPending={busy} onPress={() => void archive()}>
              <ArchiveIcon className="i" aria-hidden />
              {t.advanced.archive}
            </Button>
          </div>
        ) : null}
      </Disclosure>
    </div>
  );
}

/* ── Workspace setup: modules, space types, AI workflows, map background, template ── */

const spaceTypeLabel = (key: string) => ({ displayName: spaceType(key).label, icon: SPACE_TYPE_ICONS[key] ?? "layers" });

function OptionLabel({ title, desc, meta, icon: Icon }: { title: string; desc: string; meta?: string; icon?: IconComponent }) {
  return (
    <span className="set-opt">
      <span className="set-opt__title">
        {Icon ? <Icon className="i-sm set-opt__icon" aria-hidden /> : null}
        {title}
        {meta ? <span className="set-opt__meta">{meta}</span> : null}
      </span>
      <span className="set-opt__desc">{desc}</span>
    </span>
  );
}

function Check({ label, isSelected, isDisabled, onChange }: { label: ReactNode; isSelected: boolean; isDisabled?: boolean; onChange: () => void }) {
  return (
    <Checkbox isSelected={isSelected} isDisabled={isDisabled} onChange={onChange}>
      <Checkbox.Content>
        <Checkbox.Control>
          <Checkbox.Indicator />
        </Checkbox.Control>
        {label}
      </Checkbox.Content>
    </Checkbox>
  );
}

function SetupTab() {
  const qc = useQueryClient();
  const { workspace, id, settings } = useWorkspace();
  const t = useMessages(workspaceSettingsText);
  const lang = useLang();
  const spaces = useSpaces();
  const [busy, setBusy] = useState(false);
  // Space type names joined in the interface language ("Courses, Projects or Teams"): one placeholder value the sentence can carry.
  const list = (labels: string[], type: "conjunction" | "disjunction") => new Intl.ListFormat(LOCALES[lang], { type }).format(labels);
  const latest = useRef(settings);
  latest.current = settings;

  if (!settings) {
    return <ErrorState title={t.setup.loadFailed} description={t.setup.loadFailedDescription} onRetry={() => void qc.invalidateQueries({ queryKey: workspaceQueryKey })} />;
  }

  const tplKey = templateKey(workspace.template);
  const tpl = TEMPLATES[tplKey];
  const tplLabel = t.templates[tplKey].label;
  const setup = setupOf(settings);
  const changes = setupChanges(setup, tpl);
  const name = workspace.displayName;

  /** Applies a setup change now (navigation follows at once); Undo restores the previous setup. */
  async function apply(change: { body: WorkspaceSettings; updateMask: string }, message: string) {
    if (busy || !latest.current) return;
    const snapshot = latest.current;
    setBusy(true);
    try {
      const saved = await updateSettings(id, { ...change.body, etag: snapshot.etag }, change.updateMask);
      patchWorkspaceContext(qc, { settings: saved });
      toast(message, {
        undo: () => {
          const { body, updateMask } = setupBody(snapshot);
          void updateSettings(id, { ...body, etag: latest.current?.etag ?? saved.etag }, updateMask).then(
            (restored) => patchWorkspaceContext(qc, { settings: restored }),
            (error: unknown) => toast(errorMessage(error), { tone: "danger" }),
          );
        },
      });
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  const toggleModule = (key: ModuleKey, label: string) => {
    const on = !setup.modules[key];
    void apply({ body: { modules: { [key]: on } }, updateMask: `modules.${key}` }, on ? t.setup.moduleOn({ label, name }) : t.setup.moduleOff({ label }));
  };

  const toggleSpaceType = (key: string) => {
    const next = toggled(setup.spaceTypes, key);
    if (!next) return void toast(t.setup.keepSpaceType, { tone: "danger" });
    const types = spaceType(key, settings).plural.toLowerCase();
    const added = next.length > setup.spaceTypes.length;
    void apply(
      { body: { spaceTypes: spaceTypesWith(settings, next, spaceTypeLabel) }, updateMask: "spaceTypes" },
      added ? t.setup.spaceTypeOn({ types }) : t.setup.spaceTypeOff({ types }),
    );
  };

  const toggleWorkflow = (key: WorkflowKey, label: string) => {
    const next = toggled(setup.workflows, key);
    if (!next) return void toast(t.setup.keepWorkflow, { tone: "danger" });
    const added = next.length > setup.workflows.length;
    void apply({ body: { workflows: workflowsWith(next) }, updateMask: "workflows" }, added ? t.setup.workflowOn({ label }) : t.setup.workflowOff({ label }));
  };

  const spaceCount = (key: string) => spaces.data?.filter((s) => s.spaceType === key).length ?? 0;
  const TemplateIcon = TEMPLATE_ICON[tplKey];

  return (
    <div className="set-form set-setup">
      <FormSection title={t.setup.modulesTitle} description={t.setup.modulesDescription}>
        <div className="set-switches">
          {/* Modules held back for a later phase have no switch: nobody can turn them on yet. */}
          {MODULE_KEYS.filter((key) => !LATER_PHASE_MODULES[key]).map((key) => (
            <SwitchRow key={key} title={t.modules[key].label} description={t.modules[key].desc} isSelected={setup.modules[key]} isDisabled={busy} onChange={() => toggleModule(key, t.modules[key].label)} />
          ))}
        </div>
      </FormSection>
      {setup.modules.spaces ? (
        <FormSection title={t.setup.spaceTypesTitle} description={t.setup.spaceTypesDescription}>
          <div className="set-checks">
            {spaceTypeKeys(settings).map((key) => {
              const type = spaceType(key, settings);
              const n = spaceCount(key);
              return (
                <Check
                  key={key}
                  isSelected={setup.spaceTypes.includes(key)}
                  isDisabled={busy}
                  onChange={() => toggleSpaceType(key)}
                  label={<OptionLabel title={type.label} desc={type.desc} meta={n ? plural(n, "space") : undefined} icon={type.icon} />}
                />
              );
            })}
          </div>
        </FormSection>
      ) : null}
      {setup.modules.work && !LATER_PHASE_MODULES.work ? (
        <FormSection title={t.setup.workflowsTitle} description={t.setup.workflowsDescription}>
          <div className="set-checks">
            {WORKFLOW_KEYS.map((key) => {
              const wf = workflowOf(key)!;
              // A workflow that only runs in space types that are off can't be used: disabled, with what turns it on.
              const off = wf.spaceTypes && !(setup.modules.spaces && wf.spaceTypes.some((t) => setup.spaceTypes.includes(t)));
              const why = off
                ? setup.modules.spaces
                  ? t.setup.turnOnTypes({ types: list(wf.spaceTypes!.map((type) => spaceType(type, settings).label), "disjunction") })
                  : t.setup.turnOnSpaces
                : "";
              const where = wf.spaceTypes ? list(wf.spaceTypes.map((type) => spaceType(type, settings).plural), "conjunction") : t.setup.everywhere;
              const box = (
                <Check
                  isSelected={!off && setup.workflows.includes(key)}
                  isDisabled={busy || Boolean(off)}
                  onChange={() => toggleWorkflow(key, wf.label)}
                  label={<OptionLabel title={wf.label} desc={wf.desc} meta={off ? why : where} icon={wf.icon} />}
                />
              );
              return off ? (
                <Tip key={key} content={why}>
                  <span className="set-opt-off">{box}</span>
                </Tip>
              ) : (
                <span key={key}>{box}</span>
              );
            })}
          </div>
        </FormSection>
      ) : null}
      <FormSection title={t.setup.mapBgTitle} description={t.setup.mapBgDescription}>
        <MapBackgroundSetting />
      </FormSection>
      <FormSection title={t.setup.templateTitle} description={t.setup.templateDescription}>
        <Disclosure icon={TemplateIcon} title={t.setup.changeTemplate} summary={changes ? `${tplLabel} · ${plural(changes, "change")}` : tplLabel}>
          <ChoiceGroup<TemplateKey>
            label={t.setup.templateTitle}
            name="set-tpl"
            columns={2}
            value={tplKey}
            onChange={() => undefined}
            options={(Object.keys(TEMPLATES) as TemplateKey[]).map((k) => ({ value: k, title: t.templates[k].label, description: t.templates[k].desc, isDisabled: k !== tplKey }))}
          />
          <p className="t-xs muted mt-8">{t.setup.templateNote}</p>
        </Disclosure>
        {changes ? (
          <div className="set-reset">
            <button type="button" className="link-button" disabled={busy} onClick={() => void apply(resetBody(settings, tpl, spaceTypeLabel), t.setup.resetToast({ template: tplLabel }))}>
              {t.setup.reset({ template: tplLabel })}
            </button>
          </div>
        ) : null}
      </FormSection>
    </div>
  );
}
