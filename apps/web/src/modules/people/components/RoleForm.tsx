"use client";

import { Button, Checkbox, FieldError, Input, Label, TextField } from "@heroui/react";
import { useState, type KeyboardEvent } from "react";

import { Callout, toast } from "@/components/ui";
import { CheckIcon, PencilIcon, PlusIcon, ShieldIcon } from "@/components/ui/icons";
import { peopleText } from "@/i18n/messages/people";
import { errorMessage } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";

import { createRole, updateRole } from "../api";
import { PERMISSION_GROUPS, addsNothing, holding, roleNameError, withPermission, type WorkspaceRole } from "../model";
import { useOwnPermissions, usePeopleClient, type Directory } from "../queries";
import { Dialog } from "./Dialog";

/**
 * Create a custom role (name, description, what it adds to a member: at least one permission) or rename one (name and
 * description; its permissions are ticked in the table) — preview `M['ppl-role-form']`. A permission the caller doesn't hold
 * can't be added (the API answers ROLE_ESCALATION).
 */
export function RoleForm({ role, dir, onClose, onSaved }: { role: WorkspaceRole | null; dir: Directory; onClose: () => void; onSaved: (name: string) => void }) {
  const { ws, refresh } = usePeopleClient();
  const t = useMessages(peopleText);
  const own = useOwnPermissions();
  const [name, setName] = useState(role?.label ?? "");
  const [desc, setDesc] = useState(role?.description ?? "");
  const [perms, setPerms] = useState<string[]>([]);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const others = dir.roles.filter((r) => r.name !== role?.name).map((r) => r.label);
  const held = new Set(perms);
  const nameError = touched || (name.trim() && name.trim() !== role?.label) ? roleNameError(name, others) : "";
  const noneChosen = !role && addsNothing(perms);

  async function save() {
    setTouched(true);
    if (busy) return;
    if (roleNameError(name, others)) return document.getElementById("ppl-rf-name")?.focus();
    if (noneChosen) return document.querySelector<HTMLElement>(".ppl-rf-perms input:not(:disabled)")?.focus();
    setBusy(true);
    setFailed("");
    const details = { displayName: name.trim(), description: desc.trim() };
    try {
      const saved = role ? await updateRole(ws, role.name, details, role.etag) : await createRole(ws, { ...details, includedPermissions: perms });
      await refresh();
      onClose();
      onSaved(saved.name ?? "");
      toast(role ? t.roleForm.saved({ name: saved.displayName }) : t.roleForm.created({ name: saved.displayName }));
    } catch (error) {
      setFailed(errorMessage(error));
      setBusy(false);
    }
  }

  const onEnter = (e: KeyboardEvent) => {
    if (e.key === "Enter") void save();
  };

  return (
    <Dialog
      isOpen
      onClose={onClose}
      guard={busy}
      size={role ? "md" : "lg"}
      icon={role ? PencilIcon : ShieldIcon}
      title={role ? t.roleForm.renameTitle : t.roleForm.createTitle}
      description={role ? undefined : t.roleForm.description}
      footer={
        <>
          <Button variant="ghost" isDisabled={busy} onPress={onClose}>
            {t.common.cancel}
          </Button>
          <Button variant="primary" isPending={busy} onPress={() => void save()}>
            {role ? <CheckIcon className="i" aria-hidden /> : <PlusIcon className="i" aria-hidden />}
            {role ? t.roleForm.save : t.roleForm.create}
          </Button>
        </>
      }
    >
      {failed ? <Callout tone="danger" title={failed} /> : null}
      <TextField value={name} onChange={setName} isRequired isInvalid={Boolean(nameError)} isDisabled={busy} maxLength={40} autoFocus>
        <Label>{t.common.name}</Label>
        <Input id="ppl-rf-name" placeholder={t.roleForm.namePlaceholder} onKeyDown={onEnter} />
        <FieldError>{nameError}</FieldError>
      </TextField>
      <TextField value={desc} onChange={setDesc} isDisabled={busy} maxLength={90}>
        <Label>
          {t.common.description} <span className="label__opt">{t.common.optional}</span>
        </Label>
        <Input placeholder={t.roleForm.descriptionPlaceholder} onKeyDown={onEnter} />
      </TextField>
      {role ? null : (
        <fieldset className="fieldset ppl-rf-perms" aria-describedby={touched && noneChosen ? "ppl-rf-perms-err" : undefined}>
          <legend className="fieldset__legend">
            {t.roles.permissions}
            <span className="label__req" aria-hidden>
              *
            </span>
          </legend>
          {touched && noneChosen ? (
            <p id="ppl-rf-perms-err" className="field-error" role="alert">
              {t.roleForm.noneChosen}
            </p>
          ) : null}
          {PERMISSION_GROUPS.map((g) => (
            <div key={g.group} className="ppl-perm-group">
              <h4 className="ppl-perm-group__title">{g.title(t)}</h4>
              {g.items.map((item) => {
                const on = holding(item, held) === "all";
                const mine = item.permissions.every((p) => own.data?.has(p));
                return (
                  <Checkbox
                    key={item.id}
                    isSelected={on}
                    isDisabled={busy || !mine}
                    onChange={(next) => setPerms(withPermission(perms, item, next))}
                  >
                    <Checkbox.Content>
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      <span>{item.title(t)}</span>
                    </Checkbox.Content>
                  </Checkbox>
                );
              })}
            </div>
          ))}
        </fieldset>
      )}
    </Dialog>
  );
}
