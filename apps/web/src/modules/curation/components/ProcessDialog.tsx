"use client";

import { Button, Label, TextArea, TextField } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { LinkButton, Segmented, SwitchRow, toast } from "@/components/ui";
import { AlertCircleIcon, PlayIcon } from "@/components/ui/icons";
import { curationText } from "@/i18n/messages/curation";
import { ApiError, errorMessage } from "@/lib/api/client";
import { fmtSize } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { KnowledgeModal } from "@/modules/knowledge/components/KnowledgeModal";
import { ConceptPicker } from "@/modules/knowledge/components/ConceptPicker";
import { useKnowledgeModel } from "@/modules/knowledge/queries";
import { assignableConcepts, classSchemes } from "@/modules/knowledge/taxonomy";

import { collectionConceptUse, createIngestionRun, type IngestionRun } from "../api";
import { aipString } from "../docFilter";
import type { DocRow } from "../model";
import { useInvalidateCuration } from "../queries";

/** A run selects at most this many explicit documents; more go as a filter by name. */
const MAX_ITEMS = 1000;
/** "Use {collection}'s usual concepts" loads at most this many per collection. */
const USUAL_CONCEPTS = 8;
const NOTE_MAX = 1000;

export interface ProcessRequest {
  /** Checked documents that can be processed (explicit selection). */
  rows: readonly DocRow[];
  /** "Select all matching": the list's document filter (no count, no estimate). */
  filter?: string;
  /** Collections the selection comes from (full item names), for "Use {collection}'s usual concepts". */
  collections: readonly string[];
}

/**
 * The Process dialog (preview `M['cur-process']`): one decision — which concepts the assistant may use (All | Selected,
 * across the classification schemes; a whole branch at once) — one optional input (context for the AI) and the action.
 * Starts one ingestion run; it never publishes. Images: `readImages` (off by default) has the vision model read text in
 * every picture. `classification` goes along only when concepts are chosen or a note is given.
 */
export function ProcessDialog({ request, onClose, onStarted }: { request: ProcessRequest | null; onClose: () => void; onStarted: (run: IngestionRun, total: number | null) => void }) {
  return request ? <ProcessForm request={request} onClose={onClose} onStarted={onStarted} /> : null;
}

function ProcessForm({ request, onClose, onStarted }: { request: ProcessRequest; onClose: () => void; onStarted: (run: IngestionRun, total: number | null) => void }) {
  const m = useMessages();
  const t = useMessages(curationText);
  const p = t.process;
  const { id: ws } = useWorkspace();
  const { ctx, taxonomy } = useKnowledgeModel();
  const invalidate = useInvalidateCuration();
  const [scope, setScope] = useState<"all" | "chosen">("all");
  const [chosen, setChosen] = useState<string[]>([]);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const [readImages, setReadImages] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);

  const all = !!request.filter;
  const n = request.rows.length;
  const bytes = request.rows.reduce((s, r) => s + Number(r.item?.document?.sizeBytes ?? 0), 0);
  // Every concept the assistant may file under: the published, assignable concepts of the classification schemes.
  const assignable = classSchemes(taxonomy).flatMap((s) => assignableConcepts(taxonomy, s.name ?? ""));
  const live = new Set(assignable.map((c) => c.name ?? ""));

  // The collections' usual concepts: what their documents are filed under most (assignable ones, at most eight each).
  const usual = useQuery({
    queryKey: [ws, "items", "collection-concepts", ...request.collections] as const,
    queryFn: async () => (await Promise.all(request.collections.map((c) => collectionConceptUse(ws, c)))).map((list) => list.filter((c) => live.has(c)).slice(0, USUAL_CONCEPTS)),
    enabled: scope === "chosen" && request.collections.length > 0 && live.size > 0,
    staleTime: 60_000,
  });
  const usualConcepts = [...new Set((usual.data ?? []).flat())];
  const loadable = (usual.data ?? []).some((list) => list.some((c) => !chosen.includes(c)));
  const one = request.collections.length === 1 ? ctx.collectionNames?.get(request.collections[0]) || p.theCollection : "";

  const pickScope = (v: "all" | "chosen") => {
    setScope(v);
    setTried(false);
  };
  // Selected starts from the collection's usual concepts when the selection comes from one collection.
  const [seeded, setSeeded] = useState(false);
  if (scope === "chosen" && !seeded && request.collections.length === 1 && usual.data) {
    setSeeded(true);
    if (!chosen.length) setChosen(usualConcepts);
  }

  const hint = scope === "chosen" ? (chosen.length ? p.chosenHint(chosen.length) : p.chooseHint) : p.allHint(assignable.length);
  const error = scope === "chosen" && tried && !chosen.length ? p.chooseError : "";
  const title = all ? p.matchingTitle : p.title(n);
  const desc = all ? p.matchingDescription : p.description({ size: bytes ? fmtSize(bytes) : "" });

  const submit = async () => {
    setTried(true);
    if (scope === "chosen" && !chosen.length) return;
    const text = note.trim();
    const classification = scope === "chosen" || text ? { concepts: scope === "chosen" ? chosen : [], note: text } : undefined;
    const items = request.rows.flatMap((r) => (r.item?.name ? [r.item.name] : []));
    const selector = all
      ? { filter: request.filter }
      : items.length > MAX_ITEMS
        ? { filter: items.map((name) => `name = ${aipString(name)}`).join(" OR ") }
        : { items };
    setBusy(true);
    try {
      const run = await createIngestionRun(ws, { selector, classification, readImages });
      invalidate();
      onStarted(run, all ? null : items.length);
    } catch (e) {
      toast(e instanceof ApiError && e.reason === "VISION_MODEL_UNAVAILABLE" ? p.visionUnavailable : errorMessage(e), { tone: "danger" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <KnowledgeModal
      isOpen
      onClose={onClose}
      guard={busy}
      size="md"
      icon={PlayIcon}
      title={title}
      description={desc}
      footer={
        <>
          <Button variant="ghost" onPress={onClose} isDisabled={busy}>
            {t.common.cancel}
          </Button>
          <Button variant="primary" onPress={() => void submit()} isPending={busy}>
            <PlayIcon className="i" aria-hidden />
            {all ? t.ops.process : p.title(n)}
          </Button>
        </>
      }
    >
      <div className="proc">
        <section className="proc-sec">
          <div className="proc-sec__head">
            <h3 className="proc-sec__label">{p.conceptsLabel}</h3>
            <Segmented
              value={scope}
              onChange={pickScope}
              label={p.conceptsLabel}
              options={[
                { value: "all", label: m.common.all },
                { value: "chosen", label: p.chosen },
              ]}
            />
          </div>
          <p className="proc-sec__hint">
            <span>{hint}</span>
            {scope === "chosen" && loadable ? (
              <LinkButton
                size="sm"
                onPress={() => {
                  setChosen([...new Set([...chosen, ...usualConcepts])]);
                  setTried(false);
                }}
              >
                {one ? p.useUsual({ collection: one }) : p.useUsualMany}
              </LinkButton>
            ) : null}
          </p>
          {scope === "chosen" ? (
            <ConceptPicker
              value={chosen}
              onChange={(next) => {
                setChosen(next);
                setTried(false);
              }}
              taxonomy={taxonomy}
              label={p.chosenConcepts}
              broad
              limit={5}
              quiet
              isDisabled={busy}
            />
          ) : null}
          {error ? (
            <div className="field-error" role="alert">
              <AlertCircleIcon className="i" aria-hidden />
              <span>{error}</span>
            </div>
          ) : null}
        </section>
        <section className="proc-sec">
          <div className="proc-sec__head">
            <h3 className="proc-sec__label">{p.images}</h3>
          </div>
          <SwitchRow
            title={p.readImages}
            description={p.readImagesHelp}
            isSelected={readImages}
            isDisabled={busy}
            onChange={setReadImages}
          />
        </section>
        <section className="proc-sec">
          <div className="proc-sec__head">
            <h3 className="proc-sec__label">
              {p.context}
              <span className="label__opt">{p.optional}</span>
            </h3>
            {noteOpen || note ? null : (
              <LinkButton size="sm" onPress={() => setNoteOpen(true)}>
                {p.add}
              </LinkButton>
            )}
          </div>
          {noteOpen || note ? (
            <TextField value={note} onChange={setNote} maxLength={NOTE_MAX} isDisabled={busy} aria-label={p.context}>
              <Label className="sr-only">{p.context}</Label>
              <TextArea rows={2} autoFocus placeholder={p.contextPlaceholder} />
            </TextField>
          ) : null}
        </section>
      </div>
    </KnowledgeModal>
  );
}
