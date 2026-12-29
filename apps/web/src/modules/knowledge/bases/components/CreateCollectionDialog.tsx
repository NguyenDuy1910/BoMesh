"use client";

import { Button, Description, FieldError, Input, Label, TextField } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { ChoiceGroup } from "@/components/ui/ChoiceGroup";
import { BookIcon, PlusIcon } from "@/components/ui/icons";
import { toast } from "@/components/ui/Toast";
import { collectionsText } from "@/i18n/messages/collections";
import { errorMessage } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import { openContribute } from "../../components/contribute-store";
import { KnowledgeModal } from "../../components/KnowledgeModal";
import { invalidateKnowledge, useKnowledgeBases } from "../../queries";
import { createBase, getItemIamPolicy, setItemIamPolicy } from "../api";
import { accessInfo, collectionHref, DESC_MAX, GENERAL_ACCESS, NAME_MAX, nameError, withGeneralAccess, type GeneralAccess } from "../model";

/** Preview `M['kb-create']`: name (unique), description, who can see it. Opens the new collection. */
export function CreateCollectionDialog({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const { id, workspace } = useWorkspace();
  const qc = useQueryClient();
  const tt = useMessages(collectionsText);
  const t = tt.create;
  const router = useRouter();
  const collections = useKnowledgeBases({ showLocked: true });
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [access, setAccess] = useState<GeneralAccess>("workspace");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  const { error: err, taken } = nameError(name, collections.data ?? []);
  const shown = touched || taken ? err : "";

  function close() {
    onClose();
    setName("");
    setDesc("");
    setAccess("workspace");
    setTouched(false);
  }

  async function create() {
    if (busy) return;
    setTouched(true);
    if (err) {
      nameRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const item = await createBase(id, { displayName: name.trim(), description: desc.trim(), discoverable: access !== "private" });
      if (access === "workspace" && item.name) {
        const policy = await getItemIamPolicy(id, item.name);
        await setItemIamPolicy(id, item.name, withGeneralAccess(policy, "workspace"));
      }
      invalidateKnowledge(qc, id);
      close();
      router.push(collectionHref(item.name));
      toast(tt.common.created({ name: item.displayName ?? name.trim() }), { action: { label: t.contribute, onPress: () => openContribute({ collection: item.name }) } });
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <KnowledgeModal
      isOpen={isOpen}
      onClose={close}
      guard={busy}
      size="lg"
      icon={BookIcon}
      title={t.title}
      description={t.description}
      footerStart={<span className="t-xs muted">{t.youOwnIt}</span>}
      footer={
        <>
          <Button variant="ghost" onPress={close} isDisabled={busy}>
            {tt.common.cancel}
          </Button>
          <Button variant="primary" onPress={() => void create()} isPending={busy}>
            <PlusIcon className="i" aria-hidden />
            {t.title}
          </Button>
        </>
      }
    >
      <div className="kn-form">
        <TextField className="field" value={name} onChange={setName} isRequired isInvalid={!!shown} isDisabled={busy} maxLength={NAME_MAX} autoFocus>
          <Label>{tt.common.name}</Label>
          <Input
            ref={nameRef}
            placeholder={t.namePlaceholder}
            onKeyDown={(e) => {
              if (e.key === "Enter") void create();
            }}
          />
          {shown ? (
            <FieldError>{shown}</FieldError>
          ) : (
            <div className="row between gap-12">
              <span />
              <span className="counter">
                {name.length}/{NAME_MAX}
              </span>
            </div>
          )}
        </TextField>
        <TextField className="field" value={desc} onChange={setDesc} isDisabled={busy} maxLength={DESC_MAX}>
          <Label>
            {tt.common.description} <span className="label__opt">{tt.common.optional}</span>
          </Label>
          <Input
            placeholder={t.descriptionPlaceholder}
            onKeyDown={(e) => {
              if (e.key === "Enter") void create();
            }}
          />
          <Description>{t.descriptionHint}</Description>
        </TextField>
        <div className="field">
          <span className="label">{t.whoCanSee}</span>
          <ChoiceGroup
            label={t.whoCanSee}
            columns={3}
            value={access}
            onChange={setAccess}
            isDisabled={busy}
            options={GENERAL_ACCESS.map((key) => {
              const info = accessInfo(key, workspace);
              return { value: key, title: info.label, description: info.long, icon: info.icon };
            })}
          />
        </div>
      </div>
    </KnowledgeModal>
  );
}
