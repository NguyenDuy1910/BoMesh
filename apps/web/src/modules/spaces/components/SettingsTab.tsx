"use client";

import { Button, FieldError, Input, Label, TextArea, TextField } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { ChoiceGroup, Disclosure, FormSection, ItemIcon, List, ListItem, SaveBar, Segmented, SkeletonRows, SwitchRow, confirm, toast } from "@/components/ui";
import { ArchiveIcon, CheckIcon, ClipboardIcon, LinkIcon, MoreIcon, PencilIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import { spacesText } from "@/i18n/messages/spaces";
import { errorMessage } from "@/lib/api/client";
import { fmtNum, plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { createMaterial, deleteMaterial, materialsOf } from "@/modules/knowledge/api";
import { KnowledgeModal } from "@/modules/knowledge/components/KnowledgeModal";
import { slaDays } from "@/modules/requests/model";

import { createRequestType, deleteRequestType, deleteSpace, undeleteRequestType, undeleteSpace, updateRequestType, updateSpace, type RequestType } from "../api";
import { invalidateSpaces, useLinkableBases, useRequestTypes, useSpaces, type LinkableBase } from "../queries";
import { MAX_NAME, POLICY_OF, visibilityOf, type Space, type Visibility } from "../types";
import type { SpaceView } from "./context";
import { Menu } from "./Menu";
import { spaceNameError } from "./CreateSpaceDialog";

interface Form {
  name: string;
  desc: string;
  visibility: Visibility;
  bases: string[];
}

const formOf = (space: Space, linked: readonly string[]): Form => ({
  name: space.displayName ?? "",
  desc: space.description ?? "",
  visibility: visibilityOf(space.joinPolicy),
  bases: [...linked],
});

/** Settings (preview `settingsTab`, leads and admins): details, linked collections, request types, who can find it, archive. */
export function SettingsTab({ view }: { view: SpaceView }) {
  const bases = useLinkableBases();
  if (!bases.data) return <SkeletonRows rows={4} />;
  const linked = view.space.collections ?? [];
  return <SettingsForm key={`${view.space.etag}-${linked.join(",")}`} view={view} linked={linked} />;
}

/** One collection to link (preview `kbRow`): a collection among the space's materials. */
function CollectionSwitch({ entry, on, disabled, onChange }: { entry: LinkableBase; on: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  const t = useMessages(spacesText);
  const { base, readable } = entry;
  return (
    <SwitchRow
      title={<span translate="no">{base.displayName}</span>}
      label={base.displayName}
      description={readable ? plural(base.collection?.documentCount ?? 0, "document") : t.settings.cantRead}
      isDisabled={disabled}
      isSelected={on}
      onChange={onChange}
    />
  );
}

function SettingsForm({ view, linked }: { view: SpaceView; linked: string[] }) {
  const t = useMessages(spacesText);
  const m = useMessages();
  const { id: ws, workspace, hasModule } = useWorkspace();
  const router = useRouter();
  const qc = useQueryClient();
  const { space, type, sid } = view;
  const spaces = useSpaces();
  const bases = useLinkableBases();
  const catalog = useRequestTypes(sid);
  const [f, setF] = useState<Form>(() => formOf(space, linked));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const initial = formOf(space, linked);
  const nameErr = tried || f.name.trim() !== initial.name ? spaceNameError(f.name, spaces.data ?? [], space.name) : "";
  const dirty =
    f.name.trim() !== initial.name ||
    f.desc.trim() !== initial.desc ||
    f.visibility !== initial.visibility ||
    [...f.bases].sort().join() !== [...initial.bases].sort().join();

  const cands = (bases.data ?? []).filter((b) => b.readable || initial.bases.includes(b.base.name ?? ""));
  const saved = cands.filter((b) => initial.bases.includes(b.base.name ?? ""));
  const rest = cands.filter((b) => !initial.bases.includes(b.base.name ?? ""));
  const picked = rest.filter((b) => f.bases.includes(b.base.name ?? "")).length;
  // Same pattern as Create: a Switch per collection, linked ones first.
  const toggleBase = (name: string, on: boolean) => setF({ ...f, bases: on ? [...f.bases, name] : f.bases.filter((b) => b !== name) });
  const takesRequests = hasModule("requests") && type.key !== "course";
  const vis = t.settings.visibility;
  const visibility: { value: Visibility; title: string; description: string }[] = [
    { value: "open", title: vis.open, description: vis.openDesc({ workspace: workspace.displayName, requests: !!catalog.data?.length }) },
    { value: "discoverable", title: vis.discoverable, description: vis.discoverableDesc },
    { value: "members", title: vis.members, description: type.join === "enrolled" ? vis.membersEnrolledDesc : vis.membersDesc },
  ];

  async function save() {
    setTried(true);
    if (spaceNameError(f.name, spaces.data ?? [], space.name)) return;
    setBusy(true);
    try {
      const mask: string[] = [];
      if (f.name.trim() !== initial.name) mask.push("displayName");
      if (f.desc.trim() !== initial.desc) mask.push("description");
      if (f.visibility !== initial.visibility && f.visibility !== "private") mask.push("joinPolicy");
      if (mask.length)
        await updateSpace(
          ws,
          sid,
          { displayName: f.name.trim(), description: f.desc.trim(), joinPolicy: f.visibility === "private" ? undefined : POLICY_OF[f.visibility], etag: space.etag },
          mask,
        );
      const add = f.bases.filter((b) => !initial.bases.includes(b));
      const drop = initial.bases.filter((b) => !f.bases.includes(b));
      const dropped = await materialsOf(ws, sid, drop);
      await Promise.all([
        ...add.map((b) => createMaterial(ws, sid, b)),
        ...dropped.map((m) => deleteMaterial(ws, m.name ?? "")),
      ]);
      await invalidateSpaces(qc, ws);
      void qc.invalidateQueries({ queryKey: [ws, "items"] });
      toast(t.settings.updated);
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  // Archiving hides the space from everyone who depends on it, so it asks first (no typed name: that's for workspaces).
  async function archive() {
    const ok = await confirm({
      title: t.settings.archiveTitle({ name: space.displayName ?? "" }),
      description: t.settings.archiveDesc,
      confirmLabel: t.settings.archiveSpace,
      tone: "danger",
    });
    if (!ok) return;
    try {
      await deleteSpace(ws, sid, space.etag);
      await invalidateSpaces(qc, ws);
      router.push("/spaces");
      toast(t.settings.archived({ name: space.displayName ?? "" }), {
        undo: () =>
          void undeleteSpace(ws, sid)
            .then(() => invalidateSpaces(qc, ws))
            .catch((e) => toast(errorMessage(e), { tone: "danger" })),
      });
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    }
  }

  return (
    <>
      <div className="sp-settings">
        <FormSection title={t.common.details} description={t.settings.detailsDesc}>
          <TextField value={f.name} onChange={(name) => setF({ ...f, name })} isRequired isInvalid={!!nameErr} maxLength={MAX_NAME}>
            <Label>{t.common.name}</Label>
            <Input />
            <FieldError>{nameErr}</FieldError>
          </TextField>
          <TextField value={f.desc} onChange={(desc) => setF({ ...f, desc })} maxLength={200}>
            <Label>
              {t.settings.description} <span className="label__opt">{t.common.optional}</span>
            </Label>
            <TextArea rows={2} />
          </TextField>
        </FormSection>
        <FormSection title={m.nav.knowledge} description={t.settings.knowledgeDesc}>
          <div className="stack gap-4">
            {saved.map((b) => (
              <CollectionSwitch key={b.base.name} entry={b} on={f.bases.includes(b.base.name ?? "")} disabled={busy} onChange={(on) => toggleBase(b.base.name ?? "", on)} />
            ))}
            {rest.length ? (
              <div className="mt-8">
                <Disclosure title={t.common.linkExistingCollections} icon={LinkIcon} summary={picked ? t.common.selected(fmtNum(picked)) : t.settings.linkable(fmtNum(rest.length))}>
                  <div className="stack gap-4">
                    {rest.map((b) => (
                      <CollectionSwitch key={b.base.name} entry={b} on={f.bases.includes(b.base.name ?? "")} disabled={busy} onChange={(on) => toggleBase(b.base.name ?? "", on)} />
                    ))}
                  </div>
                </Disclosure>
              </div>
            ) : null}
            {!cands.length ? <p className="t-sm muted">{t.settings.noCollections}</p> : null}
          </div>
        </FormSection>
        {takesRequests ? (
          <FormSection title={m.nav.requests} description={t.settings.requestsDesc}>
            <RequestTypes view={view} types={catalog.data} />
          </FormSection>
        ) : null}
        <FormSection title={t.settings.whoCanFind}>
          <ChoiceGroup label={t.settings.whoCanFind} value={f.visibility} onChange={(visibility) => setF({ ...f, visibility })} options={visibility} isDisabled={busy} />
        </FormSection>
        <FormSection title={t.settings.archive}>
          {view.can("spaces.delete") ? (
            <div className="card sp-danger">
              <div className="card__header">
                <span className="item-icon item-icon--danger" aria-hidden>
                  <ArchiveIcon className="i" />
                </span>
                <div className="grow">
                  <h3 className="card__title">{t.settings.archiveSpace}</h3>
                  <p className="card__description">{t.settings.archiveCardDesc}</p>
                </div>
                <Button variant="danger-soft" onPress={() => void archive()}>
                  <ArchiveIcon aria-hidden />
                  {t.settings.archive}
                </Button>
              </div>
            </div>
          ) : (
            <p className="t-sm muted">{t.settings.onlyLeads}</p>
          )}
        </FormSection>
      </div>
      <SaveBar isDirty={dirty} isSaving={busy} saveLabel={t.common.saveChanges} onSave={() => void save()} onDiscard={() => setF(initial)} />
    </>
  );
}

/** Request types (preview `requestTypesSection`): what people can ask this office or team for. Delete is immediate with Undo. */
function RequestTypes({ view, types }: { view: SpaceView; types: RequestType[] | undefined }) {
  const t = useMessages(spacesText);
  const { id: ws } = useWorkspace();
  const qc = useQueryClient();
  const slaWords = (d: number | null) => (d === null ? "" : d <= 1 ? t.settings.nextWorkingDay : t.settings.workingDays(d));
  const [editing, setEditing] = useState<{ type?: RequestType } | null>(null);
  const canCreate = view.can("requestTypes.create");
  const canEdit = view.can("requestTypes.update");
  const canDelete = view.can("requestTypes.delete");
  if (!types) return <SkeletonRows rows={2} />;

  async function remove(rt: RequestType) {
    try {
      await deleteRequestType(rt.name ?? "", rt.etag);
      void invalidateSpaces(qc, ws);
      toast(t.settings.deleted({ name: rt.displayName ?? "" }), {
        undo: () =>
          void undeleteRequestType(rt.name ?? "")
            .then(() => invalidateSpaces(qc, ws))
            .catch((e) => toast(errorMessage(e), { tone: "danger" })),
      });
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    }
  }

  const add = canCreate ? (
    <Button variant="tertiary" onPress={() => setEditing({})}>
      <PlusIcon aria-hidden />
      {t.settings.newRequestType}
    </Button>
  ) : null;

  return (
    <>
      {types.length ? (
        <>
          <List>
            {types.map((rt) => (
              <ListItem
                key={rt.name}
                lead={<ItemIcon icon={ClipboardIcon} size="sm" />}
                title={rt.displayName}
                contentTitle
                description={[slaWords(slaDays(rt)), plural(rt.fields?.length ?? 0, "field"), rt.rules?.length ? plural(rt.rules.length, "validation rule") : ""].filter(Boolean).join(" · ")}
                actions={
                  canEdit || canDelete ? (
                    <span className="reveal-on-hover">
                      <Menu
                        label={t.settings.optionsFor({ name: rt.displayName ?? "" })}
                        nodes={[
                          ...(canEdit ? [{ id: "edit", label: t.common.edit, icon: PencilIcon, run: () => setEditing({ type: rt }) }] : []),
                          ...(canEdit && canDelete ? [{ sep: "1" }] : []),
                          ...(canDelete ? [{ id: "delete", label: t.common.delete, icon: TrashIcon, danger: true, run: () => void remove(rt) }] : []),
                        ]}
                      >
                        <Button isIconOnly size="sm" variant="ghost" aria-label={t.settings.optionsFor({ name: rt.displayName ?? "" })} className="button--muted">
                          <MoreIcon aria-hidden />
                        </Button>
                      </Menu>
                    </span>
                  ) : undefined
                }
              />
            ))}
          </List>
          {add ? <div className="mt-12">{add}</div> : null}
        </>
      ) : (
        <div className="stack gap-12">
          <p className="t-sm muted">{t.settings.noRequestTypes({ space: view.space.displayName ?? "" })}</p>
          {add ? <div>{add}</div> : null}
        </div>
      )}
      {editing ? <RequestTypeDialog view={view} type={editing.type} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

const SLA_DAYS = ["1", "2", "3", "5"];

/** New or edit request type (preview `M['sp-rt']`). */
function RequestTypeDialog({ view, type, onClose }: { view: SpaceView; type?: RequestType; onClose: () => void }) {
  const t = useMessages(spacesText);
  const { id: ws } = useWorkspace();
  const qc = useQueryClient();
  const [name, setName] = useState(type?.displayName ?? "");
  const [desc, setDesc] = useState(type?.description ?? "");
  const [sla, setSla] = useState(String(slaDays(type) ?? 2));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const err = tried && !name.trim() ? t.settings.typeNameRequired : "";
  const kept = type ? [plural(type.fields?.length ?? 0, "field"), type.rules?.length ? plural(type.rules.length, "validation rule") : ""].filter(Boolean).join(" · ") : "";
  const slaOptions = SLA_DAYS.map((value) => ({ value, label: value === "1" ? t.settings.nextDay : t.settings.days(Number(value)) }));

  async function save() {
    setTried(true);
    const n = name.trim();
    if (!n) return;
    setBusy(true);
    const data = { displayName: n, description: desc.trim(), slaDuration: `${Number(sla) * 86_400}s` };
    try {
      if (type?.name) {
        await updateRequestType(type.name, { ...data, etag: type.etag }, ["displayName", "description", "slaDuration"]);
        toast(t.settings.typeUpdated);
      } else {
        const made = await createRequestType(ws, view.sid, { ...data, fields: [{ key: "details", displayName: t.common.details, type: "TEXT", required: true }] });
        toast(t.settings.nowRequestable({ name: n }), {
          undo: () =>
            void deleteRequestType(made.name ?? "", made.etag)
              .then(() => invalidateSpaces(qc, ws))
              .catch((e) => toast(errorMessage(e), { tone: "danger" })),
        });
      }
      void invalidateSpaces(qc, ws);
      onClose();
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
      setBusy(false);
    }
  }

  return (
    <KnowledgeModal
      isOpen
      onClose={onClose}
      guard={busy}
      size="md"
      icon={ClipboardIcon}
      title={type ? t.settings.editRequestType : t.settings.newRequestType}
      description={t.settings.requestTypeDesc}
      footer={
        <>
          <Button variant="ghost" onPress={onClose} isDisabled={busy}>
            {t.common.cancel}
          </Button>
          <Button variant="primary" onPress={() => void save()} isPending={busy}>
            {type ? <CheckIcon aria-hidden /> : <PlusIcon aria-hidden />}
            {type ? t.common.saveChanges : t.settings.addRequestType}
          </Button>
        </>
      }
    >
      <div className="stack gap-16">
        <TextField value={name} onChange={setName} isRequired isInvalid={!!err} maxLength={60} autoFocus>
          <Label>{t.common.name}</Label>
          <Input placeholder={t.settings.typePlaceholder} />
          <FieldError>{err}</FieldError>
        </TextField>
        <TextField value={desc} onChange={setDesc} maxLength={160}>
          <Label>
            {t.settings.whatFor} <span className="label__opt">{t.common.optional}</span>
          </Label>
          <TextArea rows={2} placeholder={t.settings.whatForPlaceholder} />
        </TextField>
        <div className="field">
          <span className="label">{t.settings.turnaround}</span>
          <Segmented label={t.settings.turnaround} value={sla} onChange={setSla} options={slaOptions} />
          <div className="description">{t.settings.turnaroundHint}</div>
        </div>
        <p className="t-sm muted">
          {type ? t.settings.kept({ what: kept }) : t.settings.newTypeHint}
        </p>
      </div>
    </KnowledgeModal>
  );
}
