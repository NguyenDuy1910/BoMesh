"use client";

import { Button } from "@heroui/react";

import { EmptyState, FileIcon, ItemIcon, KeyValue } from "@/components/ui";
import { GitCompareIcon } from "@/components/ui/icons";
import { curationText } from "@/i18n/messages/curation";
import { fmtDateTime, fmtSize } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import type { Item } from "@/modules/knowledge/api";
import { ResourceDetails } from "@/modules/knowledge/components/ResourceDetails";
import { clip, DOC_TYPES, docTypeOf } from "@/modules/knowledge/model";
import { useItem, useKnowledgeModel } from "@/modules/knowledge/queries";

import { versionOf } from "../model";
import type { Submission } from "../queries";
import { CurationDrawer } from "./CurationDrawer";
import { useFirstPageText } from "./FirstPage";

/** Compare a submission with the published document it resembles (preview `DR['cur-compare']`). */
export function CompareDrawer({
  submission,
  related,
  contributor,
  baseName,
  onClose,
}: {
  submission: Submission | null;
  related: string;
  contributor: string;
  baseName: string;
  onClose: () => void;
}) {
  const t = useMessages(curationText);
  const other = useItem(submission ? related : null);
  const o = other.data;
  const d = submission?.item;
  const unavailable = !!submission && (other.isError || !d);
  const ver = versionOf(o?.document?.revision);
  return (
    <CurationDrawer
      isOpen={!!submission}
      onClose={onClose}
      size="xl"
      lead={<ItemIcon icon={GitCompareIcon} tone="warning" />}
      title={unavailable ? t.compare.unavailableTitle : t.compare.title}
      description={unavailable ? undefined : t.compare.description}
      footer={
        <Button variant="secondary" onPress={onClose}>
          {t.common.close}
        </Button>
      }
    >
      {unavailable ? (
        <EmptyState icon={GitCompareIcon} title={t.compare.unavailable.title} description={t.compare.unavailable.description} />
      ) : submission && d ? (
        <div className="cur-cmp">
          <SubmissionColumn submission={submission} item={d} contributor={contributor} baseName={baseName} />
          {o ? <PublishedColumn item={o} label={t.compare.publishedVersion({ v: ver })} /> : <div className="cur-cmp__col" />}
        </div>
      ) : null}
    </CurationDrawer>
  );
}

function Excerpt({ item }: { item: Item }) {
  const t = useMessages(curationText).compare;
  const page = useFirstPageText(item);
  const text = clip(page.data ?? "", 420);
  return <p className="cur-cmp__text">{text ? <span translate="no">{text}</span> : <span className="muted">{t.noText}</span>}</p>;
}

function SubmissionColumn({ submission, item, contributor, baseName }: { submission: Submission; item: Item; contributor: string; baseName: string }) {
  const t = useMessages(curationText);
  return (
    <div className="cur-cmp__col">
      <div className="t-label">{t.compare.submission}</div>
      <div className="row gap-8">
        <FileIcon name={item.document?.fileName} mime={item.document?.mimeType} />
        <span className="medium cur-cmp__name" translate="no">
          {item.displayName}
        </span>
      </div>
      <Excerpt item={item} />
      <KeyValue
        pairs={[
          [t.common.type, DOC_TYPES[docTypeOf(item.itemType)].label],
          [t.common.collection, baseName ? <span translate="no">{baseName}</span> : "—"],
          [t.common.contributor, contributor ? <span translate="no">{contributor}</span> : "—"],
          [t.compare.submitted, fmtDateTime(submission.contribution.createTime)],
          [t.common.size, fmtSize(item.document?.sizeBytes)],
        ]}
      />
    </div>
  );
}

function PublishedColumn({ item, label }: { item: Item; label: string }) {
  const { toResource } = useKnowledgeModel();
  return (
    <div className="cur-cmp__col">
      <div className="t-label">{label}</div>
      <div className="row gap-8">
        <FileIcon name={item.document?.fileName} mime={item.document?.mimeType} />
        <span className="medium cur-cmp__name" translate="no">
          {item.displayName}
        </span>
      </div>
      <Excerpt item={item} />
      <ResourceDetails resource={toResource(item)} />
    </div>
  );
}
