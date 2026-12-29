"use client";

import { useState, type ReactNode } from "react";

import type { DocumentCover } from "../api";

/**
 * A document's cover (`document.cover`: the top of its first page, produced when the content arrives) in its format's
 * shape inside a 16:10 frame, or `fallback` when there is none yet. An unreachable image (storage host down, expired
 * link) falls back like a missing one; remembered per URL so re-renders don't retry it. Decorative.
 */
export function DocCover({ cover, fallback }: { cover?: DocumentCover; fallback: ReactNode }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!cover) return <>{fallback}</>;
  const image = cover.imageUri && cover.imageUri !== broken ? cover.imageUri : undefined;
  return <>{coverView(cover, image, setBroken) ?? fallback}</>;
}

/**
 * One cover in its format's shape, inside the card's fixed 16:10 frame (nothing shifts while images load).
 * PAGE / TEXT: a portrait paper, top-aligned, fading at the bottom; SLIDE: a 16:9 slide; SHEET: a mini grid
 * with column letters and row numbers; IMAGE: the picture, cropped to fill. `null` when there is nothing to draw.
 */
export function coverView(c: DocumentCover, image: string | undefined, onBroken: (url: string) => void): ReactNode {
  const img = image ? (
    // eslint-disable-next-line @next/next/no-img-element -- signed storage URL, stable within its window; the optimizer would re-sign it
    <img className="doc-cover__img" src={image} alt="" width={c.widthPixels} height={c.heightPixels} loading="lazy" decoding="async" draggable={false} onError={() => onBroken(image)} />
  ) : null;
  const title = c.title ? <p className="doc-cover__title">{c.title}</p> : null;
  const lines = c.lines ?? [];
  switch (c.kind) {
    case "IMAGE":
      return img ? (
        <div className="doc-thumb doc-thumb--image" aria-hidden inert>
          {img}
        </div>
      ) : null;
    case "SLIDE":
      if (!img && !title && !lines.length) return null;
      return (
        <div className="doc-thumb doc-thumb--slide" aria-hidden inert>
          <div className="doc-cover__slide" translate="no">
            {img ?? (
              <div className="doc-cover__text">
                {title}
                {lines.length ? (
                  <ul>
                    {lines.slice(0, 4).map((l, i) => (
                      <li key={i}>{l}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            )}
          </div>
        </div>
      );
    case "SHEET": {
      if (img) {
        return (
          <div className="doc-thumb doc-thumb--sheet" aria-hidden inert>
            {img}
          </div>
        );
      }
      const cells = c.cells ?? [];
      if (cells.length) {
        const cols = Math.max(...cells.map((row) => row.length));
        return (
          <div className="doc-thumb doc-thumb--sheet" aria-hidden inert>
            <table className="doc-cover__grid" translate="no">
              <thead>
                <tr>
                  <th />
                  {Array.from({ length: cols }, (_, j) => (
                    <th key={j}>{String.fromCharCode(65 + j)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {cells.map((row, i) => (
                  <tr key={i}>
                    <th>{i + 1}</th>
                    {Array.from({ length: cols }, (_, j) => (
                      <td key={j}>{row[j] ?? ""}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      break;
    }
  }
  if (!img && !title && !lines.length) return null;
  return (
    <div className={c.kind === "TEXT" ? "doc-thumb doc-thumb--page doc-thumb--text" : "doc-thumb doc-thumb--page"} aria-hidden inert>
      <div className="doc-cover__paper" translate="no">
        {img ?? (
          <div className="doc-cover__text">
            {title}
            {lines.map((l, i) => (
              <p key={i}>{l}</p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
