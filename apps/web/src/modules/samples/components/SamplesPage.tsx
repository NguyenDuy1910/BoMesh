"use client";

import { buttonVariants } from "@heroui/react";
import { FileText } from "lucide-react";
import NextLink from "next/link";

import { EmptyState, ErrorState, Page, PageHeader, Section } from "@/components/ui";
import { samplesText } from "@/i18n/messages/samples";
import { useAppear } from "@/lib/appear";
import { useMessages } from "@/lib/i18n";

import { useSamples } from "../queries";
import { SampleCard, SampleSkeletons } from "./SampleCards";

const KINDS = ["QUIZ", "ANSWER", "REPORT"] as const;

/** `/samples` (preview `P.samples`): every sample, by what it is. Anyone may open it, signed in or not. */
export function SamplesPage() {
  const t = useMessages(samplesText);
  const samples = useSamples();
  const appear = useAppear(samples.isPending);
  const list = samples.data ?? [];
  let body;
  if (samples.isPending)
    body = (
      <div className="smp-kinds" aria-busy>
        <div className="smp-grid">
          <SampleSkeletons count={6} />
        </div>
      </div>
    );
  else if (samples.isError) body = <ErrorState error={samples.error} onRetry={() => samples.refetch()} />;
  else if (!list.length)
    body = (
      <EmptyState
        icon={FileText}
        title={t.list.emptyTitle}
        description={t.list.emptyDesc}
        actions={
          <NextLink href="/chat" className={buttonVariants({ variant: "primary" })}>
            {t.list.newChat}
          </NextLink>
        }
        boxed
      />
    );
  else
    body = (
      <div className={appear ? `smp-kinds ${appear}` : "smp-kinds"}>
        {KINDS.map((kind) => {
          const items = list.filter((s) => s.kind === kind);
          return items.length ? (
            <Section key={kind} title={t.kinds[kind]}>
              <div className="smp-grid">
                {items.map((s) => (
                  <SampleCard key={s.name} sample={s} plain />
                ))}
              </div>
            </Section>
          ) : null;
        })}
      </div>
    );
  return (
    <Page>
      <PageHeader title={t.title} />
      {body}
    </Page>
  );
}
