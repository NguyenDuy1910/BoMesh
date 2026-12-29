"use client";

import { Button } from "@heroui/react";
import { useEffect, useState } from "react";

import { DownloadIcon } from "@/components/ui/icons";
import { readerText } from "@/i18n/messages/reader";
import { useMessages } from "@/lib/i18n";

import { NothingToShow } from "./ReaderParts";
import type { ViewerProps } from "./viewer";

/**
 * The MEDIA representation: the original audio or video in the browser's own player. Only its metadata
 * is read until the reader presses play (`preload="metadata"`); the player streams the rest with `Range`.
 * A signed URL that stopped working is replaced once with a fresh one.
 */
export function MediaView({ representation, refresh, onMarks, onDownload }: ViewerProps) {
  const t = useMessages(readerText);
  const [src, setSrc] = useState(representation.uri);
  const [state, setState] = useState<"ok" | "retrying" | "failed">("ok");
  useEffect(() => onMarks({ total: 0, ready: true }), [onMarks]);
  if (state === "failed") {
    return (
      <NothingToShow
        title={t.viewer.mediaFailed}
        description={t.viewer.openInApp}
        actions={
          <Button variant="tertiary" onPress={onDownload}>
            <DownloadIcon className="i" aria-hidden />
            {t.download}
          </Button>
        }
      />
    );
  }
  const onError = () => {
    if (state !== "ok") return setState("failed");
    setState("retrying");
    void refresh().then((fresh) => {
      const next = fresh?.representation?.uri;
      if (next && next !== src) setSrc(next);
      else setState("failed");
    });
  };
  return (
    <div className="doc-viewer doc-viewer--media">
      {representation.mediaType === "AUDIO" ? (
        <audio className="doc-media doc-media--audio" src={src} controls preload="metadata" onError={onError} />
      ) : (
        <video className="doc-media" src={src} controls preload="metadata" playsInline onError={onError} />
      )}
    </div>
  );
}
