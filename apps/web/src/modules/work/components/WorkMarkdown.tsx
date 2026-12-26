"use client";

import "katex/dist/katex.min.css";

import Link from "next/link";
import { useMemo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import type { PluggableList } from "unified";

import { escapeLoneDollars, rehypeKatexCached } from "@/modules/chat/math";

const REMARK: PluggableList = [remarkGfm, remarkMath];
const REHYPE = [rehypeKatexCached] as PluggableList;

/**
 * Generated Markdown (drafts, guides, quizzes, synthesis), its `$…$` formulas typeset as in chat. Workspace content:
 * never localized. In its own file so the row atoms in `parts.tsx` (used by list pages) don't bring the Markdown engine
 * along.
 */
export function WorkMarkdown({ text, className }: { text: string; className?: string }) {
  // A dollar sign that opens no formula is escaped first, so an amount of money never reads as one.
  const source = useMemo(() => escapeLoneDollars(text), [text]);
  return (
    <div className={className} translate="no">
      <ReactMarkdown
        remarkPlugins={REMARK}
        rehypePlugins={REHYPE}
        components={{
          a: ({ href, children }) =>
            href?.startsWith("/") ? (
              <Link href={href} className="link">
                {children}
              </Link>
            ) : (
              <a href={href} target="_blank" rel="noreferrer" className="link">
                {children}
              </a>
            ),
        }}
      >
        {source}
      </ReactMarkdown>
    </div>
  );
}
