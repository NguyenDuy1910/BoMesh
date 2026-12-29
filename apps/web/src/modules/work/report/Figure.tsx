"use client";

import { Button, Modal, Spinner } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { EmptyState, ErrorState, SkeletonRows } from "@/components/ui";
import { CheckIcon, ImageIcon, ImageOffIcon, UploadIcon } from "@/components/ui/icons";
import { editorText } from "@/i18n/messages/editor";
import { reportText } from "@/i18n/messages/report";
import { uiText } from "@/i18n/messages/ui";
import { errorMessage, resourceId } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { listItems, quote, uploadDocument, type Item } from "@/modules/knowledge/api";
import { useItemPreview } from "@/modules/knowledge/reader/queries";

import { useTools } from "./context";
import { isDocAddress } from "./model";

/** Pictures a figure takes, and the largest one. */
const PICTURE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MAX_PICTURE_BYTES = 10 * 1024 * 1024;

/** `/doc/{item}?rev=3` → the item and the revision to show. */
function addressOf(src: string): { item: string; revision?: string } | null {
  if (!isDocAddress(src)) return null;
  const [path, query = ""] = src.slice("/doc/".length).split("?");
  const item = path?.split("/")[0] ?? "";
  return item ? { item, revision: new URLSearchParams(query).get("rev") ?? undefined } : null;
}

/** A box that stands where the picture would be, saying in words why there is none. */
function PictureGap({ title, text, tone }: { title: string; text: string; tone: "gap" | "unreadable" }) {
  const Icon = tone === "gap" ? ImageIcon : ImageOffIcon;
  return (
    <div className={`rp-picture rp-picture--${tone}`}>
      <Icon className="i" aria-hidden />
      <span className="medium">{title}</span>
      <span className="rp-picture__text">{text}</span>
    </div>
  );
}

function StoredPicture({ item, revision, alt }: { item: string; revision?: string; alt: string }) {
  const t = useTools().t.figure;
  const preview = useItemPreview(item, revision);
  const p = preview.data;
  if (preview.isPending || p?.state === "PREPARING")
    return (
      <div className="rp-picture rp-picture--loading" role="status">
        <Spinner size="sm" />
        <span>{t.loading}</span>
      </div>
    );
  const uri = p?.state === "READY" && p.representation?.kind === "IMAGE" ? p.representation.uri : undefined;
  if (!uri) return <PictureGap tone="unreadable" title={t.unreadable} text={t.unreadableText} />;
  // The signed address is the storage's own: a plain image element, as the reader's image viewer draws it.
  // eslint-disable-next-line @next/next/no-img-element -- a signed storage URL, not a static asset
  return <img className="rp-picture__img" src={uri} alt={alt} onError={() => void preview.refresh()} />;
}

/** A figure's picture: the stored image, or a box saying it is still to add or cannot be shown. */
export function FigureBox({ src, alt }: { src: string; alt: string }) {
  const t = useTools().t.figure;
  if (!src) return <PictureGap tone="gap" title={t.missing} text={t.missingText} />;
  const address = addressOf(src);
  if (!address) return <PictureGap tone="unreadable" title={t.unreadable} text={t.unreadableText} />;
  return <StoredPicture item={address.item} revision={address.revision} alt={alt} />;
}

/** The person's uploaded pictures (My files), newest first. */
function usePictures(enabled: boolean) {
  const { id, member } = useWorkspace();
  const personal = member?.personalCollection ?? "";
  return useQuery({
    queryKey: [id, "items", "report-pictures", personal],
    enabled: enabled && !!personal,
    staleTime: 30_000,
    queryFn: async (): Promise<Item[]> => {
      const page = await listItems(id, { filter: `itemKind = DOCUMENT AND ancestors:${quote(personal)}`, orderBy: "updateTime desc", pageSize: 200, view: "FULL" });
      return (page.items ?? []).filter((item) => item.state !== "DELETED" && item.document?.mimeType?.startsWith("image/") && item.document.contentState === "AVAILABLE");
    },
  });
}

/** Stores a picture among the person's files and answers the address a figure keeps. Refusals say why, in words. */
export function useUploadPicture(): (file: File) => Promise<string> {
  const { id, member } = useWorkspace();
  const t = useMessages(reportText).figure;
  const qc = useQueryClient();
  const personal = member?.personalCollection;
  return useCallback(
    async (file) => {
      if (!PICTURE_TYPES.includes(file.type)) throw new Error(t.notPicture);
      if (file.size > MAX_PICTURE_BYTES) throw new Error(t.tooLarge);
      if (!personal) throw new Error(t.unreadable);
      try {
        // The server takes a picture only as an attachment in the person's own files, like the composer's upload.
        const item = await uploadDocument(id, { parentItem: personal, file, purpose: "CONVERSATION_ATTACHMENT" });
        void qc.invalidateQueries({ queryKey: [id, "items"] });
        return `/doc/${resourceId(item.name)}`;
      } catch (error) {
        throw new Error(errorMessage(error));
      }
    },
    [id, personal, qc, t],
  );
}

/** A picture small in the chooser: its cover when the library made one, else the picture itself (an upload has no
 *  cover), read the way the figure reads it. */
function PictureThumb({ item }: { item: Item }) {
  const cover = item.document?.cover?.imageUri;
  const preview = useItemPreview(resourceId(item.name), undefined, { enabled: !cover });
  const p = preview.data;
  const uri = cover ?? (p?.state === "READY" && p.representation?.kind === "IMAGE" ? p.representation.uri : undefined);
  // eslint-disable-next-line @next/next/no-img-element -- a signed storage URL, not a static asset
  return uri ? <img src={uri} alt="" loading="lazy" /> : <ImageIcon className="i" aria-hidden />;
}

/** Choose one of the person's pictures, or upload one from this computer (the existing upload, into My files). */
function PictureDialog({ isOpen, current, onClose, onPick }: { isOpen: boolean; current: string; onClose: () => void; onPick: (src: string) => void }) {
  const t = useTools().t.figure;
  const ui = useMessages(uiText);
  const store = useUploadPicture();
  const pictures = usePictures(isOpen);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState("");
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (isOpen) setProblem("");
  }, [isOpen]);

  const upload = async (picked: File | undefined) => {
    if (!picked) return;
    setProblem("");
    setUploading(true);
    try {
      onPick(await store(picked));
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setUploading(false);
    }
  };

  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Modal.Container placement="auto" scroll="inside">
        <Modal.Dialog className="rp-pictures">
          <Modal.CloseTrigger aria-label={ui.close} />
          <Modal.Header>
            <div className="grow min-w-0">
              <Modal.Heading>{t.pickTitle}</Modal.Heading>
              <p className="modal__description">{t.pickText}</p>
            </div>
          </Modal.Header>
          <Modal.Body>
            {problem ? (
              <p className="field-error mb-8" role="alert">
                {problem}
              </p>
            ) : null}
            {pictures.isPending ? (
              <SkeletonRows rows={3} />
            ) : pictures.isError ? (
              <ErrorState error={pictures.error} onRetry={() => void pictures.refetch()} />
            ) : pictures.data.length ? (
              <ul className="rp-pictures__grid">
                {pictures.data.map((item) => {
                  const src = `/doc/${resourceId(item.name)}`;
                  const chosen = current.startsWith(src);
                  return (
                    <li key={item.name}>
                      <button type="button" className={chosen ? "rp-pictures__tile is-chosen" : "rp-pictures__tile"} aria-pressed={chosen} onClick={() => onPick(src)}>
                        <span className="rp-pictures__thumb">
                          <PictureThumb item={item} />
                        </span>
                        <span className="rp-pictures__name truncate" translate="no">
                          {item.displayName}
                        </span>
                        {chosen ? <CheckIcon className="i i-sm" aria-hidden /> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState icon={ImageIcon} title={t.noPictures} description={t.noPicturesText} compact />
            )}
          </Modal.Body>
          <Modal.Footer>
            <input
              ref={file}
              type="file"
              accept={PICTURE_TYPES.join(",")}
              hidden
              onChange={(e) => {
                void upload(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <Button variant="secondary" onPress={() => file.current?.click()} isPending={uploading}>
              <UploadIcon className="i" aria-hidden />
              {uploading ? t.uploading : t.upload}
            </Button>
            <Button slot="close" variant="ghost">
              {t.cancel}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

/** A figure of the text: its picture, and the button that gives it one (or another one). Its caption is typed in the text. */
export function ReportFigure({ src, caption, editable, selected, onChange }: { src: string; caption: string; editable: boolean; selected: boolean; onChange: (src: string) => void }) {
  const e = useMessages(editorText).figure;
  const [picking, setPicking] = useState(false);
  return (
    <>
      <FigureBox src={src} alt={caption} />
      {editable ? (
        <div className={selected || !src ? "rp-figure__act is-shown" : "rp-figure__act"}>
          <Button size="sm" variant="secondary" onPress={() => setPicking(true)}>
            <ImageIcon className="i" aria-hidden />
            {src ? e.change : e.choose}
          </Button>
        </div>
      ) : null}
      <PictureDialog
        isOpen={picking}
        current={src}
        onClose={() => setPicking(false)}
        onPick={(next) => {
          setPicking(false);
          onChange(next);
        }}
      />
    </>
  );
}
