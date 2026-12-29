"use client";

import { Button } from "@heroui/react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { UploadIcon } from "@/components/ui/icons";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusChip } from "@/components/ui/StatusChip";
import { knowledgeText } from "@/i18n/messages/knowledge";
import { useMessages } from "@/lib/i18n";
import { librarySections, sectionTitle } from "@/lib/navigation";
import { useWorkspace } from "@/lib/workspace";
import { useRequireMember } from "@/modules/auth/gate";

import { useAddToMyFiles } from "../library/my-files";
import { openContribute } from "./contribute-store";

/** A Knowledge personal section id (Foundation's `librarySections`): saved · files. */
export type LibrarySection = "saved" | "files";

/** The personal sections this member has: My files only with a personal collection. A visitor sees what a new member gets
 *  (every member has My files), each empty. */
export function useLibrarySections() {
  const { member, visitor } = useWorkspace();
  return librarySections.filter((s) => s.id !== "files" || visitor || !!member?.personalCollection);
}

/**
 * Knowledge entry point (preview `X.res.uploadBtn`): Contribute (review before publishing) for
 * contributors; otherwise Upload to My files; nothing when neither is possible. A visitor signs in first.
 */
export function ContributeButton({ variant = "secondary" }: { variant?: "primary" | "secondary" | "tertiary" }) {
  const { can, member, visitor } = useWorkspace();
  const t = useMessages(knowledgeText).header;
  const requireMember = useRequireMember();
  const { pick } = useAddToMyFiles();
  const router = useRouter();
  if (can("contributions.create")) {
    return (
      <Button variant={variant} onPress={() => requireMember("contribute", () => openContribute())}>
        <UploadIcon className="i" aria-hidden />
        {t.contribute}
      </Button>
    );
  }
  if (!visitor && !member?.personalCollection) return null;
  return (
    <Button variant={variant} onPress={() => pick(() => router.push("/knowledge/library?tab=files"))}>
      <UploadIcon className="i" aria-hidden />
      {t.upload}
    </Button>
  );
}

/** The fictional-data marker for demo workspaces (preview `X.res.demoChip`). */
export function DemoChip() {
  const t = useMessages(knowledgeText).header;
  const { workspace } = useWorkspace();
  if (!workspace.demo) return null;
  return <StatusChip label={t.demo} tone="default" dot={false} size="sm" tooltip={t.demoTip} />;
}

export interface KnowledgeHeaderProps {
  /** Browse (titled Knowledge) or a personal section (titled by its name). */
  section?: "browse" | LibrarySection;
  /** Top-row actions; defaults to the Contribute button. Pass `null` for none. */
  actions?: ReactNode;
  /** Tools centred in the top row (Browse's search and Ask AI). */
  center?: ReactNode;
  /** Short dynamic status for the top row. */
  meta?: ReactNode;
}

/**
 * Knowledge top-row header (preview `X.res.hubHeader`): Browse is titled Knowledge, a library
 * section by its name; the Demo data chip marks demo workspaces. No tab bar: the sections are
 * sidebar sub-rows.
 */
export function KnowledgeHeader({ section = "browse", actions, center, meta }: KnowledgeHeaderProps) {
  const m = useMessages();
  const title = section === "browse" ? m.nav.knowledge : sectionTitle(librarySections, section, m);
  return <PageHeader title={title} chips={<DemoChip />} meta={meta} center={center} actions={actions === undefined ? <ContributeButton /> : actions} />;
}
