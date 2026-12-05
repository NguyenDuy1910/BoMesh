"use client";

import { Button, Description, FieldError, Label, TextArea, TextField } from "@heroui/react";
import { Check, CircleCheck, Shield } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";

import { FileIcon, StatusChip } from "@/components/ui";
import { rel } from "@/lib/format";
import { KnowledgeModal } from "@/modules/knowledge/components/KnowledgeModal";
import { createOverlayStore } from "@/modules/knowledge/components/dialog-store";
import { useItem, useMemberNames } from "@/modules/knowledge/queries";

import type { Item } from "../api";
import { assessmentOf, assessmentTone, FLAG_META, NOTE_MAX, VALUE_LABEL, VERDICT_META, type DocumentAssessment } from "../assessment";

/**
 * The value assessment in the Studio (preview `assessTag`, `assessBody`, `M['cur-ack']`): a row's quiet tag, the
 * drawer's and the Review inspector's section, and the dialog that acknowledges a flagged document before it is
 * published (`acknowledgeAssessment` + `assessmentNote`).
 */

/** A row's tag: the first flag of a document that needs an acknowledgement (+n), "Đã xác nhận" once acknowledged; nothing when it's fine. */
export function AssessmentTag({ item }: { item: Item | null | undefined }) {
  const a = assessmentOf(item);
  if (!a || a.verdict === "OK" || !a.verdict) return null;
  if (a.acknowledged) {
    return (
      <span className="cur-assess-tag" title={a.acknowledged.note ? `Đã xác nhận công bố: “${a.acknowledged.note}”` : "Đã xác nhận công bố"}>
        <Check className="i i-xs" aria-hidden />
        <span>Đã xác nhận</span>
      </span>
    );
  }
  const flags = a.flags ?? [];
  const first = flags[0];
  const verdict = VERDICT_META[a.verdict];
  const tip = [verdict.label, ...flags.map((f) => FLAG_META[f].label), ...(a.reasons ?? [])].join(" · ");
  return (
    <span className="cur-assess-tags">
      <StatusChip label={first ? FLAG_META[first].label : verdict.label} tone={assessmentTone(a)} icon={Shield} size="sm" tooltip={tip} />
      {flags.length > 1 ? (
        <span className="cur-concept-more" title={flags.slice(1).map((f) => FLAG_META[f].label).join(", ")}>
          +{flags.length - 1}
        </span>
      ) : null}
    </span>
  );
}

/** One near-duplicate as a link with its name (the API returns only those the caller can read). */
function DuplicateLink({ name }: { name: string }) {
  const item = useItem(name);
  const id = name.split("/").pop() ?? "";
  return (
    <Link className="link truncate" href={`/doc/${id}`} translate="no" title={item.data?.displayName}>
      {item.data?.displayName || "Tài liệu trùng lặp"}
    </Link>
  );
}

/** The assessment in full: verdict and value, each flag (with what it means unless `compact`), reasons, duplicates, the acknowledgement. */
export function AssessmentBody({ assessment: a, compact = false }: { assessment: DocumentAssessment; compact?: boolean }) {
  const ackBy = a.acknowledged?.by;
  const members = useMemberNames(ackBy ? [ackBy] : []);
  const verdict = a.verdict ? VERDICT_META[a.verdict] : null;
  return (
    <div className="cur-assess">
      <div className="cur-assess__head">
        {verdict ? <StatusChip label={verdict.label} tone={verdict.tone} size="sm" tooltip={verdict.desc} /> : null}
        {a.value ? <span className="cur-assess__value">{VALUE_LABEL[a.value]}</span> : null}
      </div>
      {a.flags?.length ? (
        <ul className="cur-assess__flags" aria-label="Cảnh báo">
          {a.flags.map((f) => (
            <li key={f} className={`cur-assess__flag cur-assess__flag--${FLAG_META[f].tone}`}>
              <Shield className="i i-xs" aria-hidden />
              <span>
                <span className="medium">{FLAG_META[f].label}</span>
                {compact ? null : <span className="muted"> — {FLAG_META[f].desc}</span>}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {a.reasons?.length ? (
        <ul className="cur-assess__reasons" aria-label="Lý do">
          {a.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : null}
      {a.duplicates?.length ? (
        <div className="cur-assess__dups">
          <span className="t-label">Trùng nội dung với</span>
          {a.duplicates.map((d) => (
            <DuplicateLink key={d} name={d} />
          ))}
        </div>
      ) : null}
      {a.acknowledged ? (
        <div className="cur-assess__ack">
          <CircleCheck className="i i-sm" aria-hidden />
          <div className="grow">
            <div className="t-sm">
              {ackBy ? `${members.get(ackBy) || "Người duyệt"} đã xác nhận công bố` : "Đã xác nhận công bố"}
              {a.acknowledged.time ? <span className="muted"> · {rel(a.acknowledged.time)}</span> : null}
            </div>
            {a.acknowledged.note ? <blockquote className="cur-tl__text">“{a.acknowledged.note}”</blockquote> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ═══════════════ Acknowledge and publish ═══════════════ */

export type AckMode = "publish" | "approve" | "release";

export interface AckRequest {
  mode: AckMode;
  item: Item;
  /** Who will see it once published (the collection's audience), when known. */
  audience?: string;
  /** Publishes with the note (`acknowledgeAssessment` + `assessmentNote`); rejects keep the dialog open. */
  onConfirm: (note: string) => Promise<void> | void;
}

const ACK_MODE: Readonly<Record<AckMode, { title: string; go: string }>> = {
  publish: { title: "Công bố tài liệu có cảnh báo?", go: "Công bố" },
  approve: { title: "Duyệt và công bố tài liệu có cảnh báo?", go: "Duyệt và công bố" },
  release: { title: "Xác nhận và index tài liệu này?", go: "Xác nhận và index" },
};

const ackStore = createOverlayStore<AckRequest>();

/** Opens the acknowledgement dialog (rendered by `<AckHost/>`, mounted once by the Studio page). */
export const openAcknowledge = (request: AckRequest) => ackStore.open(request);

export function AckHost() {
  const request = ackStore.useCurrent();
  return request ? <AckDialog key={request.key} request={request} onClose={ackStore.close} /> : null;
}

function AckDialog({ request, onClose }: { request: AckRequest; onClose: () => void }) {
  const [note, setNote] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const a = assessmentOf(request.item);
  const m = ACK_MODE[request.mode];
  const error = tried && !note.trim() ? "Hãy nêu lý do nên công bố. Lý do được lưu cùng tài liệu." : "";
  const doc = request.item.document;

  const submit = async () => {
    setTried(true);
    if (!note.trim()) {
      ref.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await request.onConfirm(note.trim());
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <KnowledgeModal
      isOpen
      onClose={onClose}
      size="md"
      icon={Shield}
      tone="warning"
      title={m.title}
      description={`${request.audience || "Người đọc của kho tài liệu"} sẽ tìm và đọc được tài liệu, và trợ lý có thể trích dẫn tài liệu trong câu trả lời.`}
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            Hủy
          </Button>
          <Button variant="primary" onPress={() => void submit()} isPending={busy}>
            <Check className="i" aria-hidden />
            {m.go}
          </Button>
        </>
      }
    >
      <div className="cur-dec-doc">
        <FileIcon name={doc?.fileName || request.item.displayName} mime={doc?.mimeType} size="sm" />
        <span className="truncate" title={request.item.displayName} translate="no">
          {request.item.displayName}
        </span>
      </div>
      {a ? <AssessmentBody assessment={a} compact /> : null}
      <TextField className="field" value={note} onChange={setNote} isRequired isInvalid={!!error} maxLength={NOTE_MAX}>
        <Label>Vì sao vẫn công bố?</Label>
        <TextArea ref={ref} rows={3} autoFocus placeholder="VD: Quyết định công khai, chỉ có họ tên và mã số sinh viên theo đúng quy chế." />
        {error ? <FieldError>{error}</FieldError> : <Description>Được lưu cùng phiên bản này của tài liệu và trong nhật ký kiểm tra. Tối đa 500 ký tự.</Description>}
      </TextField>
    </KnowledgeModal>
  );
}
