"use client";

import { Button, buttonVariants } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";
import type { ReactNode } from "react";

import { LinkIcon, LockIcon, PencilIcon } from "@/components/ui/icons";
import { StatusChip } from "@/components/ui/StatusChip";
import { toast } from "@/components/ui/Toast";
import { readerText } from "@/i18n/messages/reader";
import { resourceId } from "@/lib/api/client";
import { fmtDate } from "@/lib/format";
import { useMessages } from "@/lib/i18n";

import type { Resource } from "../../model";
import { useItem, useMemberNames } from "../../queries";
import { openEditDetails } from "../../components/dialogs";
import { ResourceDetails } from "../../components/ResourceDetails";
import type { ItemRevision } from "../api";
import { revisionNumber } from "../links";

/** A titled rail section (preview `railSec`). */
export function RailSection({ title, extra, children }: { title: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <section className="rdr-sec">
      <div className="rdr-sec__head">
        <h3 className="rdr-sec__title">{title}</h3>
        {extra}
      </div>
      {children}
    </section>
  );
}

export interface AboutPaneProps {
  resource: Resource;
  canEdit: boolean;
  revisions: readonly ItemRevision[] | undefined;
  /** Revision number on screen. */
  viewing: number;
  /** Current revision number. */
  current: number;
  onView: (v: number | undefined) => void;
}

/**
 * About tab (preview `aboutPane`): details (type, concepts per classification scheme, owner, collection,
 * source/provenance, trust, version, who can see it, then the document info; Edit for editors), the source link and
 * the collection's access for its owners, then the version history (View an older version → `?v=`).
 */
export function AboutPane({ resource: r, canEdit, revisions, viewing, current, onView }: AboutPaneProps) {
  const t = useMessages(readerText).about;
  const base = useItem(r.isPersonal ? null : r.base?.id);
  const owner = base.data?.access === "OWNER" && !r.isPersonal;
  const names = useMemberNames((revisions ?? []).map((v) => v.creator));
  const copySource = async () => {
    try {
      await navigator.clipboard.writeText(r.source.url);
      toast(t.copied);
    } catch {
      toast(t.copyFailed, { tone: "danger" });
    }
  };
  const acts = [
    r.source.url && (
      <Button key="src" size="sm" variant="ghost" onPress={() => void copySource()}>
        <LinkIcon className="i" aria-hidden />
        {t.copySource}
      </Button>
    ),
    owner && r.base && (
      <NextLink key="access" href={`/studio/collections/${resourceId(r.base.id)}?tab=access`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
        <LockIcon className="i" aria-hidden />
        {t.manageAccess}
      </NextLink>
    ),
  ].filter(Boolean);

  return (
    <>
      <RailSection
        title={t.details}
        extra={
          canEdit ? (
            <Button size="sm" variant="ghost" aria-label={t.editDetails} onPress={() => openEditDetails(r.name)}>
              <PencilIcon className="i" aria-hidden />
              {t.edit}
            </Button>
          ) : null
        }
      >
        <ResourceDetails resource={r} />
      </RailSection>
      {acts.length ? <div className="rdr-acts">{acts}</div> : null}
      <RailSection title={t.versionHistory}>
        {revisions?.length ? (
          <ol className="rdr-vers">
            {revisions.map((v) => {
              const n = revisionNumber(v.name) ?? Number(resourceId(v.name));
              const cur = n === current;
              const on = n === viewing;
              const by = v.creator ? names.get(v.creator) : undefined;
              return (
                <li key={v.name} className={clsx("rdr-ver", on && "is-on")}>
                  <span className="rdr-ver__v num">v{n}</span>
                  <span className="rdr-ver__body">
                    <span className="rdr-ver__note" translate={v.changeSummary ? "no" : undefined}>
                      {v.changeSummary || (n === 1 ? t.firstVersion : t.updated)}
                    </span>
                    <span className="rdr-ver__meta">
                      {fmtDate(v.createTime)}
                      {by ? ` · ${by}` : ""}
                    </span>
                  </span>
                  <span className="rdr-ver__trail">
                    {cur ? (
                      <StatusChip label={t.current} tone={on ? "accent" : "default"} size="sm" />
                    ) : on ? (
                      <StatusChip label={t.viewing} tone="accent" size="sm" />
                    ) : (
                      <button type="button" className="link-button" onClick={() => onView(n)}>
                        {t.view}
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="rdr-none">{revisions ? t.noVersions : t.loadingVersions}</p>
        )}
      </RailSection>
    </>
  );
}
