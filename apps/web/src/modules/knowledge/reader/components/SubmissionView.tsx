"use client";

import { Button, buttonVariants, Dropdown, Label } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";
import { useRef, useState } from "react";

import { PageChrome } from "@/components/shell/page-chrome";
import { Callout } from "@/components/ui/Callout";
import { FileIcon } from "@/components/ui/FileIcon";
import { CheckCheckIcon, DownloadIcon, EyeOffIcon, HistoryIcon, InfoIcon, MoreIcon, PencilIcon } from "@/components/ui/icons";
import { KeyValue } from "@/components/ui/KeyValue";
import { readerText } from "@/i18n/messages/reader";
import { resourceId } from "@/lib/api/client";
import { fmtDateTime, fmtSize } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import type { Contribution } from "../../api";
import { DemoChip } from "../../components/KnowledgeHeader";
import { LifecycleChip } from "../../components/LifecycleChip";
import { ContributionTimeline } from "../../library/components/ContributionTimeline";
import { contributionHref, lastEvent, type ContributionEventView } from "../../library/contributions";
import { lifecycleKey, type Resource } from "../../model";
import { useDocumentOperations } from "../../operations";
import { useItem, useMemberNames } from "../../queries";
import { RailSection } from "./AboutPane";
import { DocumentSurface } from "./DocumentSurface";
import { Meta, Rail, Updated, withNames } from "./ReaderParts";

/**
 * A document that isn't knowledge yet (preview `submissionView`): in review, changes requested,
 * not approved or unpublished. Seen only by its contributor and the collection's reviewers: a
 * preview with its lifecycle and who can see it — no Ask, no saving.
 */
export function SubmissionView({ resource: r, contribution: c }: { resource: Resource; contribution: Contribution | null }) {
  const { member, can } = useWorkspace();
  const m = useMessages();
  const t = useMessages(readerText);
  const s = t.submission;
  const ops = useDocumentOperations();
  const me = member?.name ?? "";
  const contributor = c?.contributor || r.owner || "";
  const mine = !!contributor && contributor === me;
  const reviewer = can("contributions.review") && !r.isPersonal;
  const names = useMemberNames([contributor, c?.decision?.reviewer, ...(c?.events ?? []).map((e) => e.actor)]);
  const target = useItem(c?.targetCollection || c?.suggestions?.collection || null);
  const original = useItem(c?.replacesItem || null);
  const base = target.data?.displayName || (r.isPersonal ? "" : r.base?.displayName) || "";
  const life = lifecycleKey({ item: r.item, contribution: c });
  const stage = life === "analyzing" || life === "review" ? "review" : life;
  const track = contributionHref(c ? resourceId(c.name) : null);
  const contributorName = mine ? s.you : names.get(contributor) || s.contributor;
  const collection = base || s.itsCollection;

  /* The file as submitted: viewable whether or not it has been processed. */
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvas = <DocumentSurface document={r} scrollRef={scrollRef} onDownload={() => void ops.download(r)} />;

  /* Side panel: closed by default */
  const [open, setOpen] = useState(false);

  /* Header: the decision and Track sit in the top row with the trail; the head is the document's identity */
  const meta = [
    r.typeMeta.label,
    base && <span translate="no">{base}</span>,
    mine ? s.contributedByYou : <span>{s.contributedBy({ name: names.get(contributor) || s.someone })}</span>,
    c?.createTime && <Updated key="s" at={c.createTime} kind="submitted" />,
  ];
  // One primary: Review (reviewers) or Revise (the contributor, when changes were asked for — it opens the same place as Track).
  const main =
    reviewer && stage === "review" && c ? (
      <NextLink href={`/studio?tab=documents&view=review&sel=${resourceId(c.name)}`} className={buttonVariants({ variant: "primary" })}>
        <CheckCheckIcon className="i" aria-hidden />
        {s.review}
      </NextLink>
    ) : mine && stage === "changes" ? (
      <NextLink href={track} className={buttonVariants({ variant: "primary" })}>
        <PencilIcon className="i" aria-hidden />
        {s.revise}
      </NextLink>
    ) : null;
  const trackBtn =
    mine && stage !== "changes" ? (
      <NextLink href={track} className={buttonVariants({ variant: main ? "secondary" : "primary" })}>
        <HistoryIcon className="i" aria-hidden />
        {s.track}
      </NextLink>
    ) : null;
  const more = (
    <Dropdown>
      <Button isIconOnly size="md" variant="ghost" aria-label={s.more} className="button--muted">
        <MoreIcon aria-hidden />
      </Button>
      <Dropdown.Popover placement="bottom end">
        <Dropdown.Menu aria-label={s.more} onAction={(key) => (key === "details" ? setOpen(!open) : void ops.download(r))}>
          <Dropdown.Item id="details" textValue={open ? s.hideDetails : s.showDetails}>
            <InfoIcon className="i" aria-hidden />
            <Label>{open ? s.hideDetails : s.showDetails}</Label>
          </Dropdown.Item>
          <Dropdown.Item id="download" textValue={t.download}>
            <DownloadIcon className="i" aria-hidden />
            <Label>{t.download}</Label>
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );

  /* Banner: why only some people can see it, and what happens next */
  const byName = (e?: ContributionEventView) => (e?.by === me && me ? s.who.you : (e?.by && names.get(e.by)) || s.aReviewer);
  const quote = (e?: ContributionEventView) =>
    e?.text ? (
      <blockquote className="rdr-sub-quote" translate="no">
        {e.text}
      </blockquote>
    ) : null;
  const audience = withNames(s.audience({ name: contributorName, collection }), [mine ? "" : contributorName, collection]);
  let banner: React.ReactNode;
  if (stage === "review") {
    banner = (
      <Callout
        tone="accent"
        icon={EyeOffIcon}
        title={life === "analyzing" ? s.inReviewReading : s.inReview}
        description={
          <>
            {audience} {s.notSearchable}
          </>
        }
      />
    );
  } else if (stage === "changes") {
    const e = c ? lastEvent(c, "changes") : undefined;
    banner = (
      <Callout
        tone="warning"
        title={s.changesBy({ who: byName(e) })}
        description={
          <>
            {quote(e)}
            {audience} {s.notSearchable}
          </>
        }
      />
    );
  } else if (stage === "rejected") {
    const e = c ? lastEvent(c, "rejected") : undefined;
    banner = (
      <Callout
        tone="danger"
        title={m.state.lifecycle.rejected.label}
        description={
          <>
            {quote(e)}
            {s.wontPublish} {audience}
          </>
        }
      />
    );
  } else if (stage === "unpublished") {
    banner = (
      <Callout
        tone="default"
        icon={EyeOffIcon}
        title={m.state.lifecycle.unpublished.label}
        description={
          <>
            {s.unpublished} {audience}
          </>
        }
      />
    );
  } else {
    banner = <Callout tone="default" title={<LifecycleChip lifecycle={life} noTip />} description={audience} />;
  }

  const crumbs =
    mine || !reviewer
      ? [{ label: m.nav.knowledge, href: "/knowledge" }, { label: m.nav.myFiles, href: contributionHref() }, { label: r.title }]
      : [{ label: m.nav.documents, href: "/studio?tab=documents&view=review" }, { label: r.title }];

  return (
    <div className="rdr rdr--sub">
      <PageChrome
        hero
        title={r.title}
        extra={<LifecycleChip lifecycle={life} />}
        meta={<Meta parts={meta} className="row gap-6" />}
        actions={
          <>
            {main}
            {trackBtn}
            {more}
          </>
        }
        crumbs={crumbs}
      />
      <header className="rdr-head">
        <div className="rdr-head__row">
          <FileIcon type={r.ext} mime={r.mime} name={r.fileName} size="lg" />
          <div className="rdr-head__main">
            <div className="rdr-head__title-row">
              <h1 className="rdr-head__title" title={r.title} translate="no">
                {r.title}
              </h1>
              <LifecycleChip lifecycle={life} />
              <DemoChip />
            </div>
            <Meta parts={meta} />
          </div>
        </div>
      </header>
      <div className={clsx("rdr-body", open && "has-rail")}>
        <div className="rdr-canvas" id="rdr-scroll" ref={scrollRef}>
          <div className="rdr-banners">{banner}</div>
          {canvas}
        </div>
        {open ? (
          <Rail title={s.about} onClose={() => setOpen(false)}>
            <section className="rdr-sec">
              <KeyValue
                pairs={[
                  [s.status, <LifecycleChip key="s" lifecycle={life} size="sm" />],
                  [s.collection, <span translate="no">{base || "—"}</span>],
                  [s.contributorLabel, mine ? s.who.you : names.get(contributor) ? <span translate="no">{names.get(contributor)}</span> : s.who.someone],
                  c?.createTime ? [s.submitted, fmtDateTime(c.createTime)] : null,
                  c?.replacesItem
                    ? [
                        s.newVersionOf,
                        original.data ? (
                          <NextLink className="link" href={`/doc/${resourceId(original.data.name)}`} translate="no">
                            {original.data.displayName}
                          </NextLink>
                        ) : (
                          s.earlierDocument
                        ),
                      ]
                    : null,
                  [s.file, `${(r.ext || s.fileKind).toUpperCase()} · ${fmtSize(r.sizeBytes)}`],
                ]}
              />
            </section>
            {c ? (
              <RailSection title={s.history}>
                <ContributionTimeline contribution={c} compact />
              </RailSection>
            ) : null}
          </Rail>
        ) : null}
      </div>
    </div>
  );
}
