"use client";

import clsx from "clsx";
import { createContext, memo, useContext, useEffect, useState, type CSSProperties } from "react";

import { FileIcon, WorkspaceMark } from "@/components/ui";
import {
  CircleDashedIcon,
  ClockIcon,
  FilesIcon,
  FolderIcon,
  type IconComponent,
  LibraryIcon,
  LockIcon,
  MinusIcon,
  ShieldCheckIcon,
} from "@/components/ui/icons";
import { mapText } from "@/i18n/messages/map";
import { fmtNum, plural, rel } from "@/lib/format";
import { textOf, useMessages } from "@/lib/i18n";
import { useRequireMember } from "@/modules/auth/gate";

import { conceptIcon } from "../conceptIcon";
import type { Resource } from "../model";
import { openDocumentPreview } from "../preview/store";
import { CLUSTER_SHOW, type AtlasCollection, type AtlasNode } from "./layout";
import { splitMatches } from "./match";
import { useContainerDocs } from "./queries";

/**
 * What a container box shows besides its name: its icon and the small type line ("" = none). Collections: Collection
 * for a root, Folder below (the contract has no level vocabulary). Concepts: their own icon (else the nearest broader
 * one's); the scheme's name (`scheme`) on top concepts only, never a guessed level word.
 */
export function containerLook(c: AtlasCollection, scheme: string): { Icon: IconComponent; type: string } {
  if (c.kind === "collection") {
    const kinds = textOf(mapText).kinds;
    return c.depth === 1 ? { Icon: LibraryIcon, type: kinds.collection } : { Icon: FolderIcon, type: kinds.folder };
  }
  if (c.kind === "unclassified") return { Icon: CircleDashedIcon, type: "" };
  return { Icon: conceptIcon(c.icon), type: c.depth === 1 ? scheme : "" };
}

const NEW_DAYS = 14;
const DAY = 86_400_000;
const box = (n: AtlasNode, tone?: string): CSSProperties => ({
  left: n.x,
  top: n.y,
  width: n.w,
  height: n.h,
  ...(tone ? ({ "--tone": tone } as CSSProperties) : {}),
});

/** Text with the matched words marked. */
export function Marked({ text, words }: { text: string; words: readonly string[] }) {
  if (!words.length) return <>{text}</>;
  return (
    <>
      {splitMatches(text, words).map((p, i) =>
        p.hit ? (
          <mark key={i} className="srch-hl">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

/** Verified or review due · new (preview `docMarks`). */
export function DocMarks({ r }: { r: Resource }) {
  const m = useMessages();
  const t = useMessages(mapText).nodes;
  return (
    <>
      {r.trust.state === "verified" ? (
        <span className="an-mark" title={m.state.verification.verified.label}>
          <ShieldCheckIcon className="i i-xs an-ok" aria-hidden />
          <span className="sr-only">{m.state.verification.verified.label}</span>
        </span>
      ) : r.trust.state === "review" ? (
        <span className="an-mark" title={m.state.verification.review.label}>
          <ClockIcon className="i i-xs an-due" aria-hidden />
          <span className="sr-only">{m.state.verification.review.label}</span>
        </span>
      ) : null}
      {r.updated && Date.now() - Date.parse(r.updated) < NEW_DAYS * DAY ? <span className="an-new">{t.new}</span> : null}
    </>
  );
}

/** Opens the shared document preview; the root collection lets a locked document offer Request access. Opening a document
 *  is a member's step: a visitor signs in first, then it opens. */
function useOpenDoc() {
  const requireMember = useRequireMember();
  return (r: Resource, root?: string) => requireMember({ doc: r.id, title: r.title }, () => openDocumentPreview({ item: r.item.name ?? r.id, from: "map", collection: root }));
}

/** A document row inside a cluster or the inspector. */
export function DocRow({ r, words = [], root }: { r: Resource; words?: readonly string[]; root?: string }) {
  const openDoc = useOpenDoc();
  return (
    <button type="button" className="an-row" onClick={() => openDoc(r, root)}>
      <FileIcon size="sm" name={r.fileName} mime={r.mime} />
      <span className="an-row__title" translate="no" title={r.title.length > 30 ? r.title : undefined}>
        <Marked text={r.title} words={words} />
      </span>
      <DocMarks r={r} />
    </button>
  );
}

export interface ShellProps {
  node: AtlasNode;
  dim: boolean;
}

export const WorkspaceNode = memo(function WorkspaceNode({ node, dim, name, logo }: ShellProps & { name: string; logo?: string }) {
  const t = useMessages(mapText).kinds;
  return (
    <div className={clsx("an an--ws", dim && "is-dim")} style={box(node)} data-node="ws">
      <WorkspaceMark name={name} logo={logo} size={32} />
      <span className="an__text">
        <span className="an__type">{t.workspace}</span>
        <span className="an__title" translate="no">
          {name}
        </span>
      </span>
    </div>
  );
});

export interface OrgNodeProps extends ShellProps {
  /** The lens scheme's name (the type line of a top concept); "" for the Collections lens. */
  scheme: string;
  selected: boolean;
  words: readonly string[];
  onSelect: (id: string) => void;
  onToggle: (id: string) => void;
}

/** A container (collection, folder, concept, Not classified): the whole box selects; the handle on its right edge folds it. */
export const OrgNode = memo(function OrgNode({ node, dim, scheme, selected, words, onSelect, onToggle }: OrgNodeProps) {
  const t = useMessages(mapText);
  const c = node.coll!;
  const locked = node.kind === "locked";
  const look = containerLook(c, scheme);
  const Icon = locked ? LockIcon : look.Icon;
  const type = locked ? t.kinds.restricted : look.type;
  return (
    <div
      className={clsx(
        "an an--org",
        node.kind === "root" && "an--root",
        locked && "an--locked",
        c.kind === "unclassified" && "an--plain",
        dim && "is-dim",
        !dim && selected && "is-sel",
      )}
      style={box(node, locked ? undefined : node.tone)}
      data-node={node.id}
      data-anc={node.anc.join(" ")}
    >
      <button type="button" className="an__main" aria-pressed={selected} onClick={() => onSelect(node.id)}>
        <span className="an__icon">
          <Icon className="i" aria-hidden />
        </span>
        <span className="an__text">
          {type ? (
            <span className="an__type" translate="no">
              {type}
            </span>
          ) : null}
          <span className="an__title" translate="no">
            <Marked text={c.displayName} words={words} />
          </span>
        </span>
        {locked ? null : (
          <span className="an__count num" title={plural(c.count, "document")}>
            {fmtNum(c.count)}
          </span>
        )}
      </button>
      {node.hasKids ? (
        <button
          type="button"
          className="an__handle"
          aria-expanded={!!node.open}
          aria-label={node.open ? t.nodes.collapseNamed({ name: c.displayName }) : t.nodes.expandNamed({ name: c.displayName })}
          title={node.open ? t.nodes.collapse : t.nodes.expand}
          onClick={() => onToggle(node.id)}
        >
          {node.open ? <MinusIcon className="i i-xs" aria-hidden /> : <span className="num">{node.hidden}</span>}
        </button>
      ) : null}
    </div>
  );
});

/** A concept territory's mark (preview band header): its icon on its colour; Not classified's is muted. */
export function ConceptMark({ c }: { c: AtlasCollection }) {
  const { Icon } = containerLook(c, "");
  const plain = c.kind === "unclassified";
  return (
    <span className={clsx("kb-mark", plain && "kb-mark--muted")} style={{ "--kb-mark": "20px", ...(plain ? {} : { background: c.tone }) } as CSSProperties} aria-hidden>
      <Icon className="i i-xs" />
    </span>
  );
}

/* ═══════════════ Documents: loaded per container while its boxes are near the view ═══════════════ */

/** Whether an element is within 600 px of the canvas (IntersectionObserver rooted at the viewport), kept up to date. */
export const NearViewContext = createContext<HTMLElement | null>(null);
function useNearView<T extends Element>(): [(el: T | null) => void, boolean] {
  // The element as state: a group switching between boxes and a cluster swaps its sentinel, which is observed afresh.
  const [el, ref] = useState<T | null>(null);
  const root = useContext(NearViewContext);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!el) return;
    const io = new IntersectionObserver((entries) => setNear(entries.at(-1)?.isIntersecting ?? false), { root, rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [el, root]);
  return [ref, near];
}

export interface DocGroupProps {
  /** The container's document boxes (one by one) or its cluster, laid out. */
  nodes: readonly AtlasNode[];
  container: AtlasCollection;
  /** The root collection (Collections lens), so a locked document can offer Request access. */
  root?: string;
  tone: string;
  dim: boolean;
  /** Far zoom: documents are bars and counts, so nothing loads (Fit on a large map would request every container). */
  far: boolean;
  onMore: (container: string) => void;
}

/** One container's documents: individual boxes or a cluster, filled in while they are near the view at a zoom that shows titles. */
export const DocGroup = memo(function DocGroup({ nodes, container, root, tone, dim, far, onMore }: DocGroupProps) {
  const t = useMessages(mapText).nodes;
  const [ref, near] = useNearView<HTMLDivElement>();
  const { docs, isError } = useContainerDocs(container, near && !far);
  const openDoc = useOpenDoc();
  const cluster = nodes[0]?.kind === "cluster" ? nodes[0] : null;
  if (cluster) {
    const rows = cluster.all ? docs : docs.slice(0, CLUSTER_SHOW);
    const shown = cluster.rows ?? CLUSTER_SHOW;
    const rest = (cluster.total ?? 0) - (cluster.all ? (cluster.total ?? 0) : CLUSTER_SHOW);
    return (
      <div
        className={clsx("an an--cluster", dim && "is-dim")}
        style={box(cluster, tone)}
        data-node={cluster.id}
        data-anc={cluster.anc.join(" ")}
      >
        <div ref={ref} className="an-sentinel" aria-hidden />
        <div className="an-cluster__head">
          <FilesIcon className="i i-sm" aria-hidden />
          <span className="an__title">{plural(cluster.total ?? 0, "document")}</span>
        </div>
        <div className="an-cluster__rows">
          {rows.length
            ? rows.map((r) => <DocRow key={r.id} r={r} root={root} />)
            : Array.from({ length: Math.min(shown, 12) }, (_, i) => (
                <span key={i} className="an-row an-row--skel" aria-hidden>
                  <span className="skeleton" />
                </span>
              ))}
          {isError ? <span className="an-row an-row--note">{t.docsFailed}</span> : null}
        </div>
        <button type="button" className="an-cluster__more" aria-expanded={!!cluster.all} onClick={() => onMore(container.name)}>
          {cluster.all ? t.collapse : t.more(rest)}
        </button>
      </div>
    );
  }
  return (
    <>
      <div ref={ref} className="an-sentinel" style={box(nodes[0])} aria-hidden />
      {nodes.map((n, i) => {
        const r = docs[n.index ?? i];
        return r ? (
          <button
            key={n.id}
            type="button"
            className={clsx("an an--doc", dim && "is-dim")}
            style={box(n, tone)}
            data-node={n.id}
            data-anc={n.anc.join(" ")}
            onClick={() => openDoc(r, root)}
          >
            <FileIcon size="sm" name={r.fileName} mime={r.mime} />
            <span className="an__text">
              <span className="an__title" translate="no" title={r.title.length > 30 ? r.title : undefined}>
                {r.title}
              </span>
              <span className="an__meta">{rel(r.updated)}</span>
            </span>
            <DocMarks r={r} />
          </button>
        ) : (
          <div key={n.id} className={clsx("an an--doc an--skel", dim && "is-dim")} style={box(n, tone)} data-node={n.id} aria-hidden>
            <span className="skeleton an-skel__icon" />
            <span className="skeleton an-skel__line" />
          </div>
        );
      })}
    </>
  );
});

/** A matched document while searching (its item came with the search results). */
export const SearchDoc = memo(function SearchDoc({
  node,
  r,
  words,
  root,
  dim,
}: {
  node: AtlasNode;
  r: Resource;
  words: readonly string[];
  root?: string;
  dim: boolean;
}) {
  const openDoc = useOpenDoc();
  return (
    <button
      type="button"
      className={clsx("an an--doc", dim && "is-dim")}
      style={box(node, node.tone)}
      data-node={node.id}
      data-anc={node.anc.join(" ")}
      onClick={() => openDoc(r, root)}
    >
      <FileIcon size="sm" name={r.fileName} mime={r.mime} />
      <span className="an__text">
        <span className="an__title" translate="no">
          <Marked text={r.title} words={words} />
        </span>
        <span className="an__meta">{rel(r.updated)}</span>
      </span>
      <DocMarks r={r} />
    </button>
  );
});
