"use client";

import { Button, buttonVariants } from "@heroui/react";
import clsx from "clsx";
import { Check, X } from "lucide-react";
import NextLink from "next/link";

import { startTour } from "@/components/shell/overlays";
import { IconButton, LinkButton, ProgressBar, toast } from "@/components/ui";
import { LANDING_PATH } from "@/lib/navigation";
import { focusComposer } from "@/modules/chat/components/NewChatBox";
import { ResDot } from "@/modules/knowledge/components/ResourceRow";

import type { StartSteps } from "../model";

/**
 * Getting started under New chat's composer (preview `X.onboarding.gettingStarted`, `.onb-start`): three steps, each done
 * by doing it for real (a question asked, a document opened, one saved), each with one button while it's open — Ask
 * focuses the composer, Browse opens Knowledge, Find one opens Knowledge and says where Save is. Once all three are done it
 * says so until the member hides it. "Take the tour" restarts the product tour; × hides it, with Undo.
 */
export function GettingStarted({ steps, onHide }: { steps: StartSteps; onHide: (hidden: boolean) => void }) {
  const action = buttonVariants({ size: "sm", variant: "tertiary" });
  const hide = () => {
    onHide(true);
    toast("Đã ẩn phần Bắt đầu", { undo: () => onHide(false) });
  };
  const list = [
    {
      done: steps.asked,
      title: "Đặt câu hỏi đầu tiên",
      desc: "Mỗi câu trả lời đều ghi rõ lấy từ tài liệu nào.",
      action: (
        <Button size="sm" variant="tertiary" onPress={focusComposer}>
          Hỏi
        </Button>
      ),
    },
    {
      done: steps.opened,
      title: "Mở một tài liệu",
      desc: "Xem những gì không gian làm việc đang có, theo lĩnh vực, nghiệp vụ hoặc loại tài liệu.",
      action: (
        <NextLink href={LANDING_PATH} className={action}>
          Tra cứu
        </NextLink>
      ),
    },
    {
      done: steps.saved,
      title: "Lưu tài liệu bạn sẽ cần dùng lại",
      desc: "Chọn biểu tượng dấu trang trên tài liệu. Tài liệu đã lưu nằm trong mục Tài liệu › Đã lưu.",
      action: (
        <NextLink href={LANDING_PATH} className={action} onClick={() => toast("Chọn biểu tượng dấu trang trên một tài liệu để lưu tài liệu đó.")}>
          Tìm tài liệu
        </NextLink>
      ),
    },
  ];
  const done = list.filter((s) => s.done).length;

  if (done === list.length)
    return (
      <section className="onb-start onb-start--done" aria-labelledby="onb-start-title">
        <div className="onb-start__head">
          <span className="onb-start__ok" aria-hidden>
            <Check className="i i-sm" />
          </span>
          <div className="grow">
            <h2 className="onb-start__title" id="onb-start-title">
              Bạn đã sẵn sàng
            </h2>
            <p className="onb-start__desc">Bạn đã hỏi, đọc và lưu tài liệu.</p>
          </div>
          <Button size="sm" variant="tertiary" onPress={hide}>
            Ẩn
          </Button>
        </div>
      </section>
    );

  return (
    <section className="onb-start" aria-labelledby="onb-start-title">
      <div className="onb-start__head">
        <div className="grow">
          <h2 className="onb-start__title" id="onb-start-title">
            Bắt đầu
          </h2>
          <p className="onb-start__desc">
            <span>{`Đã xong ${done}/${list.length}`}</span>
            <ResDot />
            <LinkButton onPress={startTour}>Xem hướng dẫn</LinkButton>
          </p>
        </div>
        <div className="onb-start__bar">
          <ProgressBar value={(done / list.length) * 100} label="Bắt đầu" />
        </div>
        <IconButton icon={X} tip="Ẩn phần Bắt đầu" size="sm" onPress={hide} />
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
                {s.done ? <span className="sr-only"> (đã xong)</span> : null}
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
