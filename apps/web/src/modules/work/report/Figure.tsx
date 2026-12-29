"use client";

import { Button, Modal, Spinner } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { EmptyState, ErrorState, SkeletonRows } from "@/components/ui";
import { CheckIcon, ImageIcon, ImageOffIcon, UploadIcon } from "@/components/ui/icons";
import { uiText } from "@/i18n/messages/ui";
import { errorMessage, resourceId } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { listItems, quote, uploadDocument, type Item } from "@/modules/knowledge/api";
import { useItemPreview } from "@/modules/knowledge/reader/queries";

import { BlockMenu, useStoreCaptioned } from "./Blocks";
import { anchors, useLayout, useTools } from "./context";
import { captionName, cleanName, figureMarkdown, isDocAddress, type Block } from "./model";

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
  const { id, member } = useWorkspace();
  const qc = useQueryClient();
  const pictures = usePictures(isOpen);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState("");
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (isOpen) setProblem("");
  }, [isOpen]);

  const upload = async (picked: File | undefined) => {
    const personal = member?.personalCollection;
    if (!picked || !personal) return;
    if (!PICTURE_TYPES.includes(picked.type)) return setProblem(t.notPicture);
    if (picked.size > MAX_PICTURE_BYTES) return setProblem(t.tooLarge);
    setProblem("");
    setUploading(true);
    try {
      // The server takes a picture only as an attachment in the person's own files, like the composer's upload.
      const item = await uploadDocument(id, { parentItem: personal, file: picked, purpose: "CONVERSATION_ATTACHMENT" });
      void qc.invalidateQueries({ queryKey: [id, "items"] });
      onPick(`/doc/${resourceId(item.name)}`);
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

/** A figure opened for editing: its caption, the name sentences point to it by, and its picture. */
export function FigureEditor({ block }: { block: Block }) {
  const { t, setEditing } = useTools();
  const { blocks } = useLayout();
  const ui = useMessages(uiText);
  const save = useStoreCaptioned(block);
  // The fields keep what is being typed; the block's text is written from them on every change.
  const [figure, setFigure] = useState({ caption: block.caption ?? "", name: block.name ?? null, src: block.src ?? "" });
  const [name, setName] = useState(figure.name ?? "");
  const [picking, setPicking] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus({ preventScroll: true }), []);

  const store = (next: typeof figure, rename?: { from: string | null; to: string | null }) => {
    setFigure(next);
    save(figureMarkdown(next), rename);
  };
  const commitName = (typed: string) => {
    const clean = cleanName(typed) || null;
    setName(clean ?? "");
    if (clean !== figure.name) store({ ...figure, name: clean }, { from: figure.name, to: clean });
  };
  const close = () => {
    // A captioned figure gets a name, so a sentence can point to it.
    if (figure.caption.trim() && !figure.name) commitName(captionName(figure.caption, blocks.flatMap((b) => (b.name ? [b.name] : []))));
    setEditing(null);
  };

  return (
    <div className="rp-edit rp-edit--figure" id={anchors.block(block.start)} onKeyDown={(e) => e.key === "Escape" && !picking && close()}>
      <div className="rp-edit__bar" role="toolbar" aria-label={t.block.figure}>
        <Button size="sm" variant="ghost" className="rp-tool" onPress={() => setPicking(true)}>
          <ImageIcon className="i" aria-hidden />
          {figure.src ? t.figure.change : t.figure.choose}
        </Button>
        {figure.src ? (
          <Button size="sm" variant="ghost" className="rp-tool" onPress={() => store({ ...figure, src: "" })}>
            {t.figure.remove}
          </Button>
        ) : null}
        <span className="grow" />
        <BlockMenu start={block.start} />
        <Button size="sm" variant="primary" onPress={close}>
          <CheckIcon className="i" aria-hidden />
          {ui.done}
        </Button>
      </div>
      <FigureBox src={figure.src} alt={figure.caption} />
      <div className="rp-edit__fields">
        <label className="field grow">
          <span className="label">{t.figure.caption}</span>
          <input ref={first} className="input" value={figure.caption} translate="no" onChange={(e) => store({ ...figure, caption: e.target.value.replace(/[\n\r]/g, " ") })} />
        </label>
        <label className="field rp-edit__name">
          <span className="label">{t.figure.name}</span>
          <input className="input" value={name} translate="no" spellCheck={false} aria-describedby={`rp-name-${block.start}`} onChange={(e) => setName(e.target.value)} onBlur={(e) => commitName(e.target.value)} />
        </label>
      </div>
      <p className="description" id={`rp-name-${block.start}`}>
        {t.figure.nameHint}
      </p>
      <PictureDialog
        isOpen={picking}
        current={figure.src}
        onClose={() => setPicking(false)}
        onPick={(src) => {
          setPicking(false);
          store({ ...figure, src });
        }}
      />
    </div>
  );
}
