"use client";

import { Button, buttonVariants } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";
import type { ReactNode } from "react";

import { EmptyState } from "@/components/ui";
import type { IconComponent } from "@/components/ui/icons";
import { samplesText } from "@/i18n/messages/samples";
import { useMessages } from "@/lib/i18n";

import { sampleHref, type SampleKind } from "../api";
import { samplesOfKinds } from "../model";
import { useSamples } from "../queries";
import { useSampleActions } from "../useSampleActions";
import { SampleCard } from "./SampleCards";

export interface SampleEmptyProps {
  icon: IconComponent;
  title: string;
  description: string;
  /** Whose results are shown under it, one sample per entry; the first one is what "Try a sample" opens. */
  kinds: readonly SampleKind[];
  /** The way on with the person's own things; default: a file of theirs, in New chat. */
  action?: ReactNode;
  /** The workspace already has what this page is for: its own action leads and the sample comes second. */
  ownFirst?: boolean;
  className?: string;
}

/**
 * An empty member screen (preview `X.samples.empty`): what the feature gives, "Try a sample" and the person's own way on,
 * then one or two finished results as they would look here. Without samples (none shipped, or they didn't load) it is the
 * plain empty state with its own action.
 */
export function SampleEmpty({ icon, title, description, kinds, action, ownFirst, className }: SampleEmptyProps) {
  const t = useMessages(samplesText).empty;
  const samples = samplesOfKinds(useSamples().data ?? [], kinds);
  const first = samples[0];
  const sample = first ? (
    <NextLink key="try" href={sampleHref(first)} className={buttonVariants({ variant: ownFirst ? "secondary" : "primary" })}>
      {t.try}
    </NextLink>
  ) : null;
  const own = <span key="own" className="contents">{action ?? <MyFileButton />}</span>;
  return (
    <section className={clsx("smp-empty", className)}>
      <EmptyState icon={icon} title={title} description={description} actions={ownFirst ? [own, sample] : [sample, own]} />
      {samples.length ? (
        <div className="smp-empty__samples">
          {samples.map((s) => (
            <SampleCard key={s.name} sample={s} />
          ))}
        </div>
      ) : null}
    </section>
  );
}

/** A file of the person's own, straight into New chat's composer. */
export function MyFileButton({ label }: { label?: string }) {
  const t = useMessages(samplesText).empty;
  const { withMyFile } = useSampleActions();
  return (
    <Button variant="secondary" onPress={() => withMyFile()}>
      {label ?? t.useMyFile}
    </Button>
  );
}
