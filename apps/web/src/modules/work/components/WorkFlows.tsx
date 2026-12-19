"use client";

import { Button, Dropdown, Label } from "@heroui/react";
import { ChevronDown, Plus, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import type { Key } from "react";

import { EmptyState, ItemIcon } from "@/components/ui";
import { workText } from "@/i18n/messages/work";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { useRequireMember } from "@/modules/auth/gate";

import { newWorkHref, type Workflow, type WorkflowId } from "../kinds";

/** Workflow cards (preview `flowCards`). */
export function FlowCards({ flows, onPick }: { flows: readonly Workflow[]; onPick: (id: WorkflowId) => void }) {
  return (
    <div className="work-flows">
      {flows.map((f) => (
        <button key={f.id} type="button" className="card card--action work-flow" onClick={() => onPick(f.id)}>
          <ItemIcon icon={f.icon} tone="accent" />
          <span className="work-flow__body">
            <span className="work-flow__title">{f.label}</span>
            <span className="work-flow__desc">{f.desc}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

/** First run: what each workflow makes (preview `firstRun`). Starting one is a member's step: a visitor signs in first. */
export function FirstRun({ flows }: { flows: readonly Workflow[] }) {
  const router = useRouter();
  const requireMember = useRequireMember();
  const { hasModule } = useWorkspace();
  const t = useMessages(workText).flows;
  if (!flows.length) {
    const spaces = hasModule("spaces");
    return (
      <EmptyState
        icon={Sparkles}
        title={t.nothingTitle}
        description={spaces ? t.nothingSpaces : t.nothingAdmin}
        actions={
          spaces ? (
            <Button variant="primary" onPress={() => router.push("/spaces")}>
              {t.browseSpaces}
            </Button>
          ) : null
        }
        boxed
      />
    );
  }
  return (
    <>
      <div className="work-intro">
        <div className="t-heading">{t.introTitle}</div>
        <p className="t-sm muted mt-4">{t.introText}</p>
      </div>
      <FlowCards flows={flows} onPick={(workflow) => requireMember(null, () => router.push(newWorkHref({ workflow })))} />
    </>
  );
}

/** New: one workflow is a direct button; several open the "New ▾" workflow menu (preview `newButton`). A visitor signs in
 *  first, then the new work opens. */
export function NewWorkMenu({ flows, space }: { flows: readonly Workflow[]; space?: string }) {
  const router = useRouter();
  const requireMember = useRequireMember();
  const t = useMessages(workText).flows;
  const start = (workflow: WorkflowId) => requireMember(null, () => router.push(newWorkHref({ workflow, space })));
  const only = flows.length === 1 ? flows[0] : null;
  if (only)
    return (
      <Button variant="primary" onPress={() => start(only.id)}>
        <only.icon className="i" aria-hidden />
        {only.label}
      </Button>
    );
  return (
    <Dropdown>
      <Button variant="primary">
        <Plus className="i" aria-hidden />
        {t.new}
        <ChevronDown className="i" aria-hidden />
      </Button>
      <Dropdown.Popover placement="bottom end">
        <Dropdown.Menu aria-label={t.newMenu} onAction={(key: Key) => start(String(key) as WorkflowId)}>
          {flows.map((f) => (
            <Dropdown.Item key={f.id} id={f.id} textValue={f.label}>
              <f.icon className="i" aria-hidden />
              <Label>{f.label}</Label>
            </Dropdown.Item>
          ))}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}
