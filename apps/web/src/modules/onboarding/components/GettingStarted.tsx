"use client";

import { Button, buttonVariants } from "@heroui/react";
import clsx from "clsx";
import { Check, X } from "lucide-react";
import NextLink from "next/link";

import { startTour } from "@/components/shell/overlays";
import { IconButton, LinkButton, ProgressBar, toast } from "@/components/ui";
import { onboardingText } from "@/i18n/messages/onboarding";
import { useMessages } from "@/lib/i18n";
import { BROWSE_PATH } from "@/lib/navigation";
import { focusComposer } from "@/modules/chat/components/NewChatBox";
import { ResDot } from "@/modules/knowledge/components/ResourceRow";

import type { StartSteps } from "../model";

/**
 * Getting started under New chat's composer (preview `X.onboarding.gettingStarted`, `.onb-start`): three steps, each done
 * by doing it for real (a question asked, a document opened, one saved), each with one button while it's open — Ask
 * focuses the composer, Browse opens Knowledge, Find one opens Knowledge and says where Save is. Once all three are done it
 * says so until the member hides it. "Take the tour" restarts the product tour; × hides it, with Undo.
 */
export function GettingStarted({ steps, onHide, className }: { steps: StartSteps; onHide: (hidden: boolean) => void; className?: string }) {
  const t = useMessages(onboardingText).start;
  const action = buttonVariants({ size: "sm", variant: "tertiary" });
  const hide = () => {
    onHide(true);
    toast(t.hidden, { undo: () => onHide(false) });
  };
  const list = [
    {
      done: steps.asked,
      title: t.ask.title,
      desc: t.ask.desc,
      action: (
        <Button size="sm" variant="tertiary" onPress={() => focusComposer()}>
          {t.ask.action}
        </Button>
      ),
    },
    {
      done: steps.opened,
      title: t.open.title,
      desc: t.open.desc,
      action: (
        <NextLink href={BROWSE_PATH} className={action}>
          {t.open.action}
        </NextLink>
      ),
    },
    {
      done: steps.saved,
      title: t.save.title,
      desc: t.save.desc,
      action: (
        <NextLink href={BROWSE_PATH} className={action} onClick={() => toast(t.save.hint)}>
          {t.save.action}
        </NextLink>
      ),
    },
  ];
  const done = list.filter((s) => s.done).length;

  if (done === list.length)
    return (
      <section className={clsx("onb-start onb-start--done", className)} aria-labelledby="onb-start-title">
        <div className="onb-start__head">
          <span className="onb-start__ok" aria-hidden>
            <Check className="i i-sm" />
          </span>
          <div className="grow">
            <h2 className="onb-start__title" id="onb-start-title">
              {t.allSetTitle}
            </h2>
            <p className="onb-start__desc">{t.allSetDesc}</p>
          </div>
          <Button size="sm" variant="tertiary" onPress={hide}>
            {t.hide}
          </Button>
        </div>
      </section>
    );

  return (
    <section className={clsx("onb-start", className)} aria-labelledby="onb-start-title">
      <div className="onb-start__head">
        <div className="grow">
          <h2 className="onb-start__title" id="onb-start-title">
            {t.title}
          </h2>
          <p className="onb-start__desc">
            <span>{t.progress({ done, total: list.length })}</span>
            <ResDot />
            <LinkButton onPress={startTour}>{t.tour}</LinkButton>
          </p>
        </div>
        <div className="onb-start__bar">
          <ProgressBar value={(done / list.length) * 100} label={t.title} />
        </div>
        <IconButton icon={X} tip={t.hideTip} size="sm" onPress={hide} />
      </div>
      <ol className="onb-start__steps">
        {list.map((s, i) => (
          <li key={s.title} className={clsx("onb-step", s.done && "is-done")}>
            <span className="onb-step__mark" aria-hidden>
              {s.done ? <Check className="i i-sm" /> : i + 1}
            </span>
            <div className="onb-step__body">
              <h3 className="onb-step__title">
                {s.title}
                {s.done ? <span className="sr-only">{t.doneSuffix}</span> : null}
              </h3>
              <p className="onb-step__desc">{s.desc}</p>
            </div>
            {s.done ? null : s.action}
          </li>
        ))}
      </ol>
    </section>
  );
}
