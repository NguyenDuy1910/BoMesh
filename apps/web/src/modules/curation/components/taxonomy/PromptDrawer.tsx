"use client";

import { Button, Input, TextField } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useState, type KeyboardEvent } from "react";

import { ErrorState, ItemIcon, SkeletonRows } from "@/components/ui";
import { ArrowRightIcon, BotIcon, CopyIcon } from "@/components/ui/icons";
import { taxonomyText } from "@/i18n/messages/taxonomy";
import { fmtNum } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { copyText } from "@/modules/chat/download";
import { ConceptTag } from "@/modules/knowledge/components/ConceptTag";
import { classSchemes, conceptLabel, schemeLabel, type Taxonomy } from "@/modules/knowledge/taxonomy";

import { useClassificationPrompt, useConceptRules } from "../../queries";
import { testClassification } from "../../taxonomyApi";
import { CurationDrawer } from "../CurationDrawer";
import { DOT, Sec, useRuleWhen } from "./parts";

/** Characters of one document's part (metadata and leading excerpts) in the prompt, for the estimate. */
const EXCERPT_CHARACTERS = 12_000;
/** Where one document's part of the prompt starts (`document_contract.md` "Processing"). */
const EACH_MARKERS = ["<settled>", "<candidates>", "<document_title>"];

const pct = (v: number | undefined, fallback: number) => `${Math.round((v ?? fallback) * 100)}%`;

/**
 * How the assistant classifies (preview `DR['tx-prompt']`): each classification scheme's policy and thresholds, the rules
 * checked before the model (ListConceptRules, in words), a box to test a title against the published schemes
 * (TestClassification, nothing stored),
 * and the prompt in its two parts — shared by every document (cached by the provider) and one document's. Loads while open.
 */
export function PromptDrawer({ isOpen, onClose, taxonomy: t }: { isOpen: boolean; onClose: () => void; taxonomy: Taxonomy }) {
  const tx = useMessages(taxonomyText);
  const { id: ws } = useWorkspace();
  const q = useClassificationPrompt({ enabled: isOpen });
  const [title, setTitle] = useState("");
  const test = useMutation({ mutationFn: (sample: string) => testClassification(ws, { title: sample }) });
  const data = q.data;
  const rules = (useConceptRules("", { enabled: isOpen }).data ?? []).filter((r) => r.then && t.byName.has(r.then));
  const when = useRuleWhen(t, rules);
  const prompt = data?.prompt ?? "";
  const cut = Math.min(...EACH_MARKERS.map((m) => prompt.indexOf(m)).filter((i) => i > 0), prompt.length);
  const shared = prompt.slice(0, cut).trimEnd();
  const each = prompt.slice(cut);
  const tokens = (characters: number) => fmtNum(Math.ceil(characters / 4));
  const schemes = classSchemes(t);
  const run = () => {
    if (title.trim()) test.mutate(title.trim());
  };
  const onEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    run();
  };
  const result = test.data;

  return (
    <CurationDrawer
      isOpen={isOpen}
      onClose={onClose}
      size="xl"
      lead={<ItemIcon icon={BotIcon} tone="accent" />}
      title={tx.prompt.title}
      description={
        data
          ? tx.prompt.desc({ shared: tokens(shared.length), each: tokens(each.length + EXCERPT_CHARACTERS) })
          : undefined
      }
      footer={
        <>
          <Button variant="ghost" onPress={onClose}>
            {tx.common.close}
          </Button>
          <Button variant="primary" isDisabled={!prompt} onPress={() => void copyText(prompt, tx.prompt.copied)}>
            <CopyIcon className="i" aria-hidden />
            {tx.prompt.copy}
          </Button>
        </>
      }
    >
      {data ? (
        <div className="stack gap-16">
          <Sec title={tx.prompt.schemes} desc={tx.prompt.schemesDesc}>
            <ul className="tx-pols">
              {schemes.map((s) => (
                <li key={s.name} className="tx-pol">
                  <div className="tx-pol__head">
                    <span className="medium" translate="no">
                      {schemeLabel(s)}
                    </span>
                    <span className="muted">{s.publishedVersion ? tx.common.version(s.publishedVersion) : tx.common.notPublished}</span>
                  </div>
                  <div className="tx-pol__meta">
                    <span>{tx.prompt.policy[s.llmPolicy ?? "ALWAYS"]}</span>
                    {DOT}
                    <span>{tx.prompt.thresholds({ auto: pct(s.autoThreshold, 0.85), review: pct(s.reviewThreshold, 0.5) })}</span>
                    {DOT}
                    <span>{s.cardinality?.max == null ? tx.prompt.anyNumber : tx.prompt.upTo(s.cardinality.max)}</span>
                    {s.cardinality?.primary ? (
                      <>
                        {DOT}
                        <span>{tx.prompt.onePrimary}</span>
                      </>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </Sec>
          <Sec title={tx.prompt.rules} desc={tx.prompt.rulesDesc}>
            {rules.length ? (
              <ul className="tx-rulexs">
                {rules.map((r) => (
                  <li key={r.name}>
                    <span>{when(r)}</span> <ArrowRightIcon className="i i-xs" aria-hidden />{" "}
                    <span className="medium" translate="no">
                      {conceptLabel(t, r.then)}
                    </span>
                    <span className="muted">{r.effect === "IMPLIES" ? tx.prompt.always : tx.prompt.moreLikely}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="tx-sec__empty">{tx.prompt.noRules}</p>
            )}
          </Sec>
          <Sec title={tx.prompt.test} desc={tx.prompt.testDesc}>
            <div className="tx-try">
              <div className="tx-try__form">
                <TextField className="grow" value={title} onChange={setTitle} aria-label={tx.prompt.docTitle}>
                  <Input placeholder={tx.prompt.titlePlaceholder} spellCheck={false} onKeyDown={onEnter} />
                </TextField>
                <Button variant="secondary" size="sm" onPress={run} isPending={test.isPending}>
                  {tx.prompt.run}
                </Button>
              </div>
              {test.isError ? <ErrorState title={tx.prompt.testFailed} error={test.error} boxed={false} compact /> : null}
              {result ? (
                <ul className="tx-try__out" aria-live="polite">
                  {schemes.map((s) => {
                    const mine = (result.assignments ?? []).filter((a) => a.scheme === s.name || a.concept?.startsWith(`${s.name}/`));
                    const outcome = result.outcomes?.find((o) => o.scheme === s.name)?.outcome;
                    return (
                      <li key={s.name} className="tx-try__row">
                        <span className="tx-try__scheme" translate="no">
                          {schemeLabel(s)}
                        </span>
                        <span className="tx-try__tags">
                          {mine.length ? (
                            mine.map((a) => (
                              <span key={a.concept} className="tx-try__hit">
                                <ConceptTag taxonomy={t} concept={a.concept ?? ""} suggested={a.state === "SUGGESTED"} />
                                {a.confidence != null ? <span className="muted">{pct(a.confidence, 0)}</span> : null}
                              </span>
                            ))
                          ) : (
                            <span className="muted">{outcome === "UNCERTAIN" ? tx.common.notClassified : outcome === "FAILED" ? tx.prompt.failed : "—"}</span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              {result ? <p className="t-xs muted">{result.modelCalled ? tx.prompt.askedAssistant : tx.prompt.settledByRules(result.candidates?.length ?? 0)}</p> : null}
            </div>
          </Sec>
          <Sec title={tx.prompt.shared} desc={tx.prompt.sharedDesc}>
            <pre className="tx-code" tabIndex={0} aria-label={tx.prompt.sharedLabel} translate="no">
              <code>{shared}</code>
            </pre>
          </Sec>
          {each ? (
            <Sec title={tx.prompt.each}>
              <pre className="tx-code" tabIndex={0} aria-label={tx.prompt.eachLabel} translate="no">
                <code>{each}</code>
              </pre>
            </Sec>
          ) : null}
        </div>
      ) : q.isError ? (
        <ErrorState title={tx.prompt.loadFailed} error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <SkeletonRows rows={6} />
      )}
    </CurationDrawer>
  );
}
