"use client";

import { Button, Description, FieldError, Input, Label, Modal, TextField } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { ChoiceGroup, toast, UserAvatar } from "@/components/ui";
import { BuildingIcon, GraduationIcon, type IconComponent, PlusIcon } from "@/components/ui/icons";
import { platformText } from "@/i18n/messages/platform";
import { ApiError, errorMessage } from "@/lib/api/client";
import { useDebounced } from "@/lib/debounce";
import { useMessages } from "@/lib/i18n";

import { createWorkspace, findUserByEmail, type Workspace } from "../api";
import { EMAIL_RE, newWorkspaceErrors, slugify, TEMPLATE_IDS, userName, type NewWorkspaceErrors, type TemplateId } from "../model";
import { pk, useInvalidatePlatform, usePlatformWorkspaces } from "../queries";

const FIELDS = ["name", "code", "email"] as const;

/** Preview `TPL_ICON`: the template choice tiles and the dialog's icon. */
const TEMPLATE_ICON: Record<TemplateId, IconComponent> = { ENTERPRISE: BuildingIcon, CAMPUS: GraduationIcon };

/** Preview `M['pf-ws-new']`: template → name → web address (auto, editable, unique) → first admin. */
function CreateWorkspaceForm({
  template,
  onTemplate,
  onCreated,
  onClose,
}: {
  template: TemplateId;
  onTemplate: (template: TemplateId) => void;
  onCreated: (w: Workspace) => void;
  onClose: () => void;
}) {
  const t = useMessages(platformText);
  const workspaces = usePlatformWorkspaces();
  const invalidate = useInvalidatePlatform();
  const [name, setName] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [codeEdited, setCodeEdited] = useState(false);
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverErrors, setServerErrors] = useState<NewWorkspaceErrors>({});
  const refs = { name: useRef<HTMLInputElement>(null), code: useRef<HTMLInputElement>(null), email: useRef<HTMLInputElement>(null) };

  const code = codeEdited ? codeInput : slugify(name);
  const taken = workspaces.data?.find((w) => w.code === code.trim()) ?? null;
  const all = newWorkspaceErrors({ name, code, email }, taken);
  // Errors show after the first submit; an address that's taken shows right away.
  const visible: NewWorkspaceErrors = { ...(submitted ? all : taken && code.trim() ? { code: all.code } : {}), ...serverErrors };

  const lookupEmail = useDebounced(email.trim().toLowerCase(), 350);
  const account = useQuery({
    queryKey: ["platform", "user-by-email", lookupEmail],
    queryFn: () => findUserByEmail(lookupEmail),
    enabled: EMAIL_RE.test(lookupEmail),
    staleTime: 60_000,
  });
  const validEmail = EMAIL_RE.test(email.trim());
  const acct = validEmail && account.data && account.data.email === email.trim().toLowerCase() ? account.data : null;
  const emailDescription = !validEmail ? (
    t.createWorkspace.emailHint
  ) : acct ? (
    <span className="row gap-6">
      <UserAvatar name={userName(acct)} size="xs" />
      <span>{t.createWorkspace.hasAccount(userName(acct))}</span>
    </span>
  ) : (
    t.createWorkspace.willInvite
  );

  const submit = async () => {
    if (busy) return;
    setSubmitted(true);
    setServerErrors({});
    const first = FIELDS.find((f) => all[f]);
    if (first) {
      refs[first].current?.focus();
      return;
    }
    setBusy(true);
    try {
      const created = await createWorkspace({ displayName: name.trim(), code: code.trim(), initialAdminEmail: email.trim().toLowerCase(), template });
      // The shell's own workspace list too: the first admin may be you, and "Open workspace" needs membership.
      await invalidate(pk.workspaces, pk.users, pk.memberships, ["shell", "my-workspaces"]);
      onCreated(created);
      onClose();
      const workspace = created.displayName ?? "";
      toast(
        acct
          ? t.createWorkspace.createdWithAdmin({ workspace, admin: userName(acct) })
          : t.createWorkspace.createdWithInvite({ workspace, email: email.trim().toLowerCase() }),
      );
    } catch (error) {
      if (error instanceof ApiError && error.reason === "WORKSPACE_CODE_TAKEN") {
        setServerErrors({ code: t.createWorkspace.codeTaken });
        refs.code.current?.focus();
      } else if (error instanceof ApiError && error.fieldViolations.length) {
        const next: NewWorkspaceErrors = {};
        for (const v of error.fieldViolations) {
          if (v.field === "displayName") next.name = v.description;
          else if (v.field === "code") next.code = v.description;
          else if (v.field === "initialAdminEmail") next.email = v.description;
        }
        setServerErrors(next);
        if (!Object.keys(next).length) toast(errorMessage(error), { tone: "danger" });
      } else {
        toast(errorMessage(error), { tone: "danger" });
      }
    } finally {
      setBusy(false);
    }
  };

  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") void submit();
  };

  return (
    <>
      <Modal.Body>
        <div className="stack gap-16">
          <div className="field">
            <span className="label">{t.shared.template}</span>
            <div className="pf-tpl">
              <ChoiceGroup
                label={t.shared.template}
                value={template}
                onChange={onTemplate}
                columns={2}
                isDisabled={busy}
                options={TEMPLATE_IDS.map((id) => ({ value: id, title: t.templates[id].label, description: t.templates[id].description, icon: TEMPLATE_ICON[id] }))}
              />
            </div>
          </div>
          <TextField
            fullWidth
            isRequired
            value={name}
            onChange={(v) => {
              setName(v);
              setServerErrors({});
            }}
            isInvalid={Boolean(visible.name)}
            isDisabled={busy}
            autoFocus
          >
            <Label>{t.createWorkspace.name}</Label>
            <Input
              ref={refs.name}
              placeholder={template === "CAMPUS" ? t.createWorkspace.namePlaceholderCampus : t.createWorkspace.namePlaceholderEnterprise}
              maxLength={60}
              onKeyDown={onEnter}
            />
            <FieldError>{visible.name}</FieldError>
          </TextField>
          <TextField
            fullWidth
            isRequired
            value={code}
            onChange={(v) => {
              setCodeInput(v);
              setCodeEdited(v.trim() !== "");
              setServerErrors({});
            }}
            isInvalid={Boolean(visible.code)}
            isDisabled={busy}
          >
            <Label>{t.createWorkspace.webAddress}</Label>
            <div className="pf-prefix">
              <span className="pf-prefix__text" aria-hidden>
                {typeof window === "undefined" ? "bomesh.app" : window.location.host}/
              </span>
              <Input ref={refs.code} placeholder="litware" className="mono" spellCheck={false} onKeyDown={onEnter} />
            </div>
            {visible.code ? null : <Description>{codeEdited ? t.createWorkspace.codeEdited : t.createWorkspace.codeSuggested}</Description>}
            <FieldError>{visible.code}</FieldError>
          </TextField>
          <TextField
            fullWidth
            isRequired
            value={email}
            onChange={(v) => {
              setEmail(v);
              setServerErrors({});
            }}
            isInvalid={Boolean(visible.email)}
            isDisabled={busy}
          >
            <Label>{t.createWorkspace.firstAdmin}</Label>
            <Input ref={refs.email} placeholder="name@company.com" inputMode="email" autoComplete="off" spellCheck={false} autoCapitalize="off" onKeyDown={onEnter} />
            {visible.email ? null : <Description>{emailDescription}</Description>}
            <FieldError>{visible.email}</FieldError>
          </TextField>
        </div>
      </Modal.Body>
      <Modal.Footer>
        <span className="modal__footer-start t-xs muted">{t.createWorkspace.footnote}</span>
        <Button slot="close" variant="ghost" isDisabled={busy}>
          {t.createWorkspace.cancel}
        </Button>
        <Button variant="primary" isPending={busy} onPress={() => void submit()}>
          <PlusIcon className="i" aria-hidden />
          {t.createWorkspace.create}
        </Button>
      </Modal.Footer>
    </>
  );
}

export function CreateWorkspaceDialog({ isOpen, onClose, onCreated }: { isOpen: boolean; onClose: () => void; onCreated: (w: Workspace) => void }) {
  const t = useMessages(platformText);
  const [template, setTemplate] = useState<TemplateId>("ENTERPRISE");
  const close = () => {
    onClose();
    setTemplate("ENTERPRISE");
  };
  const Icon = TEMPLATE_ICON[template];
  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={(open) => !open && close()}>
      <Modal.Container size="md" scroll="inside">
        <Modal.Dialog>
          <Modal.CloseTrigger aria-label={t.shared.close} />
          <Modal.Header>
            <div className="row gap-12">
              <Modal.Icon>
                <Icon className="i" aria-hidden />
              </Modal.Icon>
              <div className="grow">
                <Modal.Heading>{t.createWorkspace.title}</Modal.Heading>
                <p className="modal__description">{t.createWorkspace.description}</p>
              </div>
            </div>
          </Modal.Header>
          {isOpen ? <CreateWorkspaceForm template={template} onTemplate={setTemplate} onCreated={onCreated} onClose={close} /> : null}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
