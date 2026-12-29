"use client";

import { Button, FieldError, Input, Label, TextField } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { ChoiceGroup, Disclosure, SkeletonRows, SwitchRow, toast } from "@/components/ui";
import { LinkIcon, PlusIcon, UsersIcon } from "@/components/ui/icons";
import { spacesText } from "@/i18n/messages/spaces";
import { errorMessage, resourceId } from "@/lib/api/client";
import { plural } from "@/lib/format";
import { textOf, useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { createMaterial } from "@/modules/knowledge/api";
import { createBase } from "@/modules/knowledge/bases/api";
import { KnowledgeModal } from "@/modules/knowledge/components/KnowledgeModal";

import { createSpace } from "../api";
import { invalidateSpaces, useLinkableBases, useSpaces } from "../queries";
import { inSentence, MAX_NAME, spaceType, spaceTypesOf, type Space } from "../types";

/** Name rule shared by Create and Settings (preview `nameError`). */
export function spaceNameError(name: string, spaces: readonly Space[], self?: string): string {
  const t = textOf(spacesText).createSpace;
  const n = name.trim();
  if (!n) return t.nameRequired;
  if (n.length > MAX_NAME) return t.nameTooLong(MAX_NAME);
  const dup = spaces.find((s) => s.name !== self && (s.displayName ?? "").trim().toLowerCase() === n.toLowerCase());
  return dup ? t.nameTaken({ name: dup.displayName ?? "" }) : "";
}

export interface CreateSpaceDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** Preselected type key (the open tab). */
  type?: string;
}

/** Create space (preview `M['sp-create']`): type, name, description, a new collection and existing ones to add to its materials. */
export function CreateSpaceDialog({ isOpen, onClose, type }: CreateSpaceDialogProps) {
  return isOpen ? <CreateSpaceForm onClose={onClose} type={type} /> : null;
}

function CreateSpaceForm({ onClose, type }: Omit<CreateSpaceDialogProps, "isOpen">) {
  const t = useMessages(spacesText);
  const m = useMessages();
  const { id: ws, settings, can } = useWorkspace();
  const router = useRouter();
  const qc = useQueryClient();
  const types = spaceTypesOf(settings);
  const spaces = useSpaces();
  const bases = useLinkableBases();
  const canCreateBase = can("items.create");
  const [kind, setKind] = useState(types.some((t) => t.key === type) ? type! : (types[0]?.key ?? ""));
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [newBase, setNewBase] = useState(canCreateBase);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const error = touched ? spaceNameError(name, spaces.data ?? []) : "";
  const linkable = (bases.data ?? []).filter((b) => b.editable);
  const linked = linkable.filter((b) => picked.includes(b.base.name ?? ""));
  const def = spaceType(kind, settings);
  const lead = inSentence(def.roles[0][1]);

  async function submit() {
    setTouched(true);
    if (spaceNameError(name, spaces.data ?? [])) return;
    setBusy(true);
    try {
      const space = await createSpace(ws, {
        displayName: name.trim(),
        description: desc.trim() || undefined,
        spaceType: kind || undefined,
        joinPolicy: def.defaultPolicy,
      });
      const links: Promise<unknown>[] = picked.map((item) => createMaterial(ws, space.name ?? "", item));
      if (newBase) {
        links.push(
          createBase(ws, {
            displayName: name.trim(),
            description: desc.trim() || t.createSpace.baseDesc({ name: name.trim() }),
            discoverable: true,
          }).then((base) => createMaterial(ws, space.name ?? "", base.name ?? "")),
        );
      }
      const results = await Promise.allSettled(links);
      void invalidateSpaces(qc, ws);
      void qc.invalidateQueries({ queryKey: [ws, "items"] });
      onClose();
      router.push(`/space/${resourceId(space.name)}`);
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed) toast(t.createSpace.createdLinkFailed({ name: name.trim(), failed }), { tone: "warning" });
      else toast(t.createSpace.created({ name: name.trim() }));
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
      size="lg"
      icon={UsersIcon}
      title={t.spacesPage.create}
      description={t.createSpace.desc}
      footerStart={<span>{t.createSpace.youllBe({ role: lead })}</span>}
      footer={
        <>
          <Button variant="ghost" onPress={onClose} isDisabled={busy}>
            {t.common.cancel}
          </Button>
          <Button variant="primary" onPress={() => void submit()} isPending={busy}>
            <PlusIcon aria-hidden />
            {t.spacesPage.create}
          </Button>
        </>
      }
    >
      <form
        className="stack gap-16"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {types.length ? (
          <div className="field sp-types">
            <span className="label">{t.createSpace.typeQuestion}</span>
            <ChoiceGroup
              label={t.createSpace.typeQuestion}
              value={kind}
              onChange={setKind}
              isDisabled={busy}
              columns={Math.min(types.length, 3)}
              options={types.map((t) => ({ value: t.key, title: t.label, description: t.desc, icon: t.icon }))}
            />
          </div>
        ) : null}
        <TextField value={name} onChange={setName} isRequired isInvalid={!!error} maxLength={MAX_NAME} isDisabled={busy} autoFocus>
          <Label>{t.common.name}</Label>
          <Input placeholder={def.key === "course" ? t.createSpace.namePlaceholderCourse : t.createSpace.namePlaceholder} />
          <FieldError>{error}</FieldError>
        </TextField>
        <TextField value={desc} onChange={setDesc} maxLength={140} isDisabled={busy}>
          <Label>
            {t.createSpace.shortDesc} <span className="label__opt">{t.common.optional}</span>
          </Label>
          <Input placeholder={t.createSpace.descPlaceholder} />
        </TextField>
        {canCreateBase || linkable.length || bases.isPending ? (
          <div className="field">
            <span className="label">{m.nav.knowledge}</span>
            <div className="stack gap-8 mt-8">
              {canCreateBase ? (
                <SwitchRow
                  title={t.createSpace.newBase}
                  description={t.createSpace.newBaseDesc}
                  isSelected={newBase}
                  onChange={setNewBase}
                  isDisabled={busy}
                />
              ) : null}
              {bases.isPending ? <SkeletonRows rows={2} /> : null}
              {linkable.length ? (
                <Disclosure
                  title={t.common.linkExistingCollections}
                  icon={LinkIcon}
                  summary={linked.length ? (linked.length === 1 ? <span translate="no">{linked[0].base.displayName}</span> : plural(linked.length, "collection")) : t.createSpace.noneLinked}
                >
                  <div className="stack gap-4">
                    {linkable.map(({ base }) => (
                      <SwitchRow
                        key={base.name}
                        title={<span translate="no">{base.displayName}</span>}
                        label={base.displayName}
                        description={plural(base.collection?.documentCount ?? 0, "document")}
                        isDisabled={busy}
                        isSelected={picked.includes(base.name ?? "")}
                        onChange={(on) => setPicked(on ? [...picked, base.name ?? ""] : picked.filter((x) => x !== base.name))}
                      />
                    ))}
                  </div>
                </Disclosure>
              ) : null}
            </div>
          </div>
        ) : null}
      </form>
    </KnowledgeModal>
  );
}
