"use client";

import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * Generated Markdown (drafts, guides, quizzes, synthesis). Workspace content: never localized. In its own file so the
 * row atoms in `parts.tsx` (used by list pages) don't bring the Markdown engine along.
 */
export function WorkMarkdown({ text, className }: { text: string; className?: string }) {
  return (
    <div className={className} translate="no">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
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
        {text}
      </ReactMarkdown>
    </div>
  );
}
