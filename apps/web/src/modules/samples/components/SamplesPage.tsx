"use client";

import { Button, buttonVariants } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";

import { EmptyState, ErrorState, Page, PageHeader, Section } from "@/components/ui";
import { FileTextIcon } from "@/components/ui/icons";
import { samplesText } from "@/i18n/messages/samples";
import { useAppear } from "@/lib/appear";
import { useMessages } from "@/lib/i18n";

import { useSamples } from "../queries";
import { useSampleActions } from "../useSampleActions";
import { SampleTile, SampleTileSkeletons } from "./SampleTile";

const KINDS = ["QUIZ", "ANSWER", "REPORT"] as const;

/** `/samples` (preview `P.samples`): every sample, by what it is, as a picture of the result. Anyone may open it, signed in or not. */
export function SamplesPage() {
  const t = useMessages(samplesText);
  const samples = useSamples();
  const { withMyFile } = useSampleActions();
  const appear = useAppear(samples.isPending);
  const list = samples.data ?? [];
  let body;
  if (samples.isPending)
    body = (
      <div className="smp-tiles" aria-busy>
        <SampleTileSkeletons count={6} />
      </div>
    );
  else if (samples.isError) body = <ErrorState error={samples.error} onRetry={() => samples.refetch()} />;
  else if (!list.length)
    body = (
      <EmptyState
        icon={FileTextIcon}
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
              <div className={clsx("smp-tiles", items.length === 2 && "smp-tiles--wide")}>
                {items.map((s) => (
                  <SampleTile key={s.name} sample={s} />
                ))}
              </div>
            </Section>
          ) : null;
        })}
      </div>
    );
  return (
    <Page>
      <PageHeader
        title={t.title}
        actions={
          list.length ? (
            <Button size="sm" onPress={() => withMyFile()}>
              {t.home.myFile}
            </Button>
          ) : null
        }
      />
      {body}
    </Page>
  );
}
