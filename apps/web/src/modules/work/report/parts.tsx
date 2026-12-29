"use client";

import "katex/dist/katex.min.css";

import { ListBox, Select } from "@heroui/react";
import Link from "next/link";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref, type TextareaHTMLAttributes } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import type { PluggableList } from "unified";

import { escapeLoneDollars, rehypeKatexCached } from "@/modules/chat/math";

import { asTyped, grownHeight } from "./autosize";
import { displayMarkdown, markerOf, type DisplayContext } from "./display";

/* ═══════════════ Fields ═══════════════ */

/**
 * A text field over a stored value that is tidied when stored (blanks collapsed, ends trimmed): the field keeps what
 * is being typed, and takes the stored value only when it changed from outside (a restore, a reload, another panel).
 */
export function useBuffered(stored: string, tidy: (text: string) => string, commit: (text: string) => void): [string, (text: string) => void] {
  const [typed, setTyped] = useState(stored);
  const sent = useRef(stored);
  useEffect(() => {
    if (stored === sent.current) return;
    sent.current = stored;
    setTyped(stored);
  }, [stored]);
  const change = (text: string) => {
    setTyped(text);
    const next = tidy(text);
    if (next === sent.current) return;
    sent.current = next;
    commit(next);
  };
  return [typed, change];
}

/**
 * `props` with every function replaced by one that keeps its identity and runs as last rendered; the same object
 * while nothing else changed. An element drawn from it is the same element from one render to the next.
 */
function useSteadyProps<P extends object>(props: P): P {
  const latest = useRef<Record<string, unknown>>({});
  latest.current = props as Record<string, unknown>;
  const steadied = useRef(new Map<string, (...args: unknown[]) => unknown>());
  const kept = useRef<Record<string, unknown> | null>(null);
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    if (typeof value !== "function") {
      next[key] = value;
      continue;
    }
    let steady = steadied.current.get(key);
    if (!steady) {
      steady = (...args) => {
        const now = latest.current[key];
        return typeof now === "function" ? (now as (...a: unknown[]) => unknown)(...args) : undefined;
      };
      steadied.current.set(key, steady);
    }
    next[key] = steady;
  }
  const before = kept.current;
  if (!before || Object.keys(before).length !== Object.keys(next).length || Object.keys(next).some((key) => before[key] !== next[key])) kept.current = next;
  return kept.current as P;
}

/**
 * A text area as tall as its text. The element keeps its own text: it is mounted with `value`, written afterwards
 * only when `value` is not what it already holds (an insertion from a menu, a restore), and says what was typed
 * through `onText`.
 *
 * React is kept from the element's text on purpose. Left to itself it writes the element's text child again on every
 * render with new props and after every change event (as `value` or as `defaultValue`), and a child written inside
 * the page makes the browser restyle the whole page for the stylesheet's `:has()` rules: on a long report each key
 * typed would cost a page. So React is given the same element on every render, and the element's `input` event is
 * taken here, before React's own listener.
 */
export function AutoTextArea({
  value,
  onText,
  ref,
  className,
  ...props
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "defaultValue" | "onChange" | "onInput"> & { value: string; onText?: (text: string) => void; ref?: Ref<HTMLTextAreaElement> }) {
  const own = useRef<HTMLTextAreaElement | null>(null);
  const [mounted] = useState(value);
  const steady = useSteadyProps(props);
  const outer = useRef(ref);
  outer.current = ref;
  const typed = useRef(onText);
  typed.current = onText;
  useEffect(() => {
    const el = own.current;
    if (!el) return;
    const taken = (event: Event) => {
      event.stopPropagation();
      if (event.type === "input") typed.current?.(el.value);
    };
    el.addEventListener("input", taken);
    el.addEventListener("change", taken);
    return () => {
      el.removeEventListener("input", taken);
      el.removeEventListener("change", taken);
    };
  }, []);
  const setRef = useCallback((el: HTMLTextAreaElement | null) => {
    own.current = el;
    const given = outer.current;
    if (typeof given === "function") given(el);
    else if (given) given.current = el;
  }, []);
  const measured = useRef<{ length: number; lines: number } | null>(null);
  useLayoutEffect(() => {
    const el = own.current;
    if (!el) return;
    const text = asTyped(value);
    if (el.value !== text) el.value = text;
    const before = measured.current;
    const now = { length: value.length, lines: value.split("\n").length };
    measured.current = now;
    /* Text that only grew can only need more room: the height is collapsed and measured again only when text was
       removed (or first shown), so the page is not laid out twice for every key typed. */
    if (before && now.length >= before.length && now.lines >= before.lines) {
      const height = grownHeight({ scroll: el.scrollHeight, client: el.clientHeight, offset: el.offsetHeight });
      if (height !== null) el.style.height = `${height}px`;
      return;
    }
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  }, [value]);
  const look = className ?? "textarea";
  return useMemo(() => <textarea {...steady} ref={setRef} defaultValue={mounted} className={look} />, [steady, setRef, mounted, look]);
}

/** One choice out of a few (HeroUI Select), named by the label beside it. */
export function Pick<V extends string>({ label, value, options, onChange, isDisabled }: { label: string; value: V; options: readonly { value: V; label: string }[]; onChange: (value: V) => void; isDisabled?: boolean }) {
  return (
    <Select aria-label={label} className="rp-pick" value={value} isDisabled={isDisabled} onChange={(key) => key != null && onChange(String(key) as V)}>
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {options.map((o) => (
            <ListBox.Item key={o.value} id={o.value} textValue={o.label}>
              {o.label}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}

/* ═══════════════ The report's Markdown ═══════════════ */

const REMARK: PluggableList = [remarkGfm, remarkMath];
const REHYPE = [rehypeKatexCached] as PluggableList;

/** A gap: its words stay, with a warning tint and a label, so it is never marked by colour alone. */
export function GapMark({ children, label }: { children: ReactNode; label: string }) {
  return (
    <mark className="rp-gap">
      <span className="sr-only">{label}: </span>
      {children}
    </mark>
  );
}

export interface MarkdownHandlers {
  /** A citation was pressed. */
  onCite?: (key: string) => void;
  /** A cross-reference was pressed. */
  onCross?: (name: string) => void;
  gapLabel: string;
  unknownCitation: (key: string) => string;
  unknownCrossref: (name: string) => string;
}

/**
 * A block of the report as the page shows it: the product's Markdown (GFM tables and lists, formulas typeset as in
 * chat), with citations as `[n]`, cross-references as their label and gaps in their own mark (`displayMarkdown`).
 * Workspace content: never localized.
 */
export const ReportMarkdown = memo(function ReportMarkdown({ text, ctx, handlers, inline }: { text: string; ctx: DisplayContext; handlers: MarkdownHandlers; inline?: boolean }) {
  // A dollar sign that opens no formula is escaped first, so an amount of money never reads as one.
  const source = useMemo(() => escapeLoneDollars(displayMarkdown(text, ctx)), [text, ctx]);
  return (
    <ReactMarkdown
      remarkPlugins={REMARK}
      rehypePlugins={REHYPE}
      // Marker addresses (`#rp-…`) are ours; everything else keeps the default safety rules.
      components={{
        ...(inline ? { p: ({ children }) => <>{children}</> } : {}),
        // A picture inside a sentence is not a figure of the report: only its words are shown.
        img: ({ alt }) => <span>{alt}</span>,
        a: ({ href, children }) => {
          const marker = markerOf(href);
          if (marker?.kind === "gap") return <GapMark label={handlers.gapLabel}>{children}</GapMark>;
          if (marker?.kind === "citation") {
            const known = ctx.citationNumbers.has(marker.value);
            return (
              <button type="button" className={known ? "rp-cite" : "rp-cite is-unknown"} title={known ? undefined : handlers.unknownCitation(marker.value)} onClick={() => handlers.onCite?.(marker.value)}>
                {children}
              </button>
            );
          }
          if (marker?.kind === "crossref") {
            const known = ctx.captions.has(marker.value);
            return (
              <button type="button" className={known ? "rp-xref" : "rp-xref is-unknown"} title={known ? undefined : handlers.unknownCrossref(marker.value)} onClick={() => handlers.onCross?.(marker.value)}>
                {children}
              </button>
            );
          }
          return href?.startsWith("/") ? (
            <Link href={href} className="link">
              {children}
            </Link>
          ) : (
            <a href={href} target="_blank" rel="noreferrer" className="link">
              {children}
            </a>
          );
        },
      }}
    >
      {source}
    </ReactMarkdown>
  );
});
