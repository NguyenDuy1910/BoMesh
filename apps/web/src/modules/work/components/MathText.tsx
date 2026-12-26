"use client";

import "katex/dist/katex.min.css";

import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import { Fragment, memo, type ReactNode } from "react";
import { jsx, jsxs } from "react/jsx-runtime";

import { mathSegments, plainOf, typeset } from "@/modules/chat/math";

/**
 * One line of a quiz — a question, an option, an explanation — with its `$…$` formulas typeset (the chat's KaTeX
 * rendering and cache, `chat/math.ts`). Text without a dollar sign is returned as it is; a dollar sign that opens no
 * formula stays a dollar sign.
 */
export const MathText = memo(function MathText({ text }: { text: string }): ReactNode {
  if (!text.includes("$")) return text;
  return mathSegments(text).map((segment, i) =>
    segment.math ? (
      <Fragment key={i}>{toJsxRuntime({ type: "root", children: typeset(segment.text, false) } as never, { Fragment, jsx, jsxs, ignoreInvalidStyle: true })}</Fragment>
    ) : (
      plainOf(segment)
    ),
  );
});
