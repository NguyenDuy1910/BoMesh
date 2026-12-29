import clsx from "clsx";

import { FileArchiveGlyph, FileDocGlyph, FileImageGlyph, FilePdfGlyph, FileSheetGlyph, FileSlideGlyph, FileTextGlyph, type IconComponent } from "./icons";

/** Visual file family: the documents have their own colour, the rest are neutral. */
export type FileKind = "pdf" | "doc" | "sheet" | "slide" | "text" | "image" | "archive";

/** Extension → family (preview `FILE_KIND`); unknown extensions are `text`. */
export const FILE_KIND: Readonly<Record<string, FileKind>> = {
  pdf: "pdf",
  doc: "doc",
  docx: "doc",
  odt: "doc",
  rtf: "doc",
  md: "text",
  txt: "text",
  html: "text",
  json: "text",
  xls: "sheet",
  xlsx: "sheet",
  ods: "sheet",
  csv: "sheet",
  tsv: "sheet",
  ppt: "slide",
  pptx: "slide",
  odp: "slide",
  key: "slide",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  svg: "image",
  zip: "archive",
};

const GLYPH: Readonly<Record<FileKind, IconComponent>> = {
  pdf: FilePdfGlyph,
  doc: FileDocGlyph,
  sheet: FileSheetGlyph,
  slide: FileSlideGlyph,
  text: FileTextGlyph,
  image: FileImageGlyph,
  archive: FileArchiveGlyph,
};

const MIME_EXT: Readonly<Record<string, string>> = {
  "application/pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "text/csv": "csv",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "text/markdown": "md",
  "text/plain": "txt",
  "text/html": "html",
  "application/json": "json",
  "image/png": "png",
  "image/jpeg": "jpg",
  "application/zip": "zip",
};

/** What identifies a file: an extension/type ("pdf"), a MIME type, or a file name. First match wins. */
export interface FileRef {
  type?: string | null;
  mime?: string | null;
  name?: string | null;
}

/** Lower-case extension for a file reference ("" when nothing identifies it). */
export function fileExt({ type, mime, name }: FileRef): string {
  if (type) return type.toLowerCase().replace(/^\./, "");
  if (mime) {
    const base = mime.toLowerCase().split(";")[0].trim();
    return MIME_EXT[base] ?? base.split("/").pop()?.split(/[.+-]/).pop() ?? "";
  }
  const match = name ? /\.([a-z0-9]+)$/i.exec(name) : null;
  return match ? match[1].toLowerCase() : "";
}

/** File family for a reference (its glyph and colour). */
export function fileKind(ref: FileRef): FileKind {
  return FILE_KIND[fileExt(ref)] ?? "text";
}

/** The format's short name: up to four upper-case extension letters ("PDF", "DOCX"); "FILE" when unknown. */
export function fileLabel(ref: FileRef): string {
  return (fileExt(ref) || "file").toUpperCase().slice(0, 4);
}

export interface FileIconProps extends FileRef {
  /** sm 24 · md 32 (default) · lg 40 px. */
  size?: "sm" | "md" | "lg";
  className?: string;
}

/** What kind of file it is (preview `fileIcon(type, size)`): a solid sheet in the format's colour, no tile. Decorative. */
export function FileIcon({ size = "md", className, ...ref }: FileIconProps) {
  const kind = fileKind(ref);
  const Glyph = GLYPH[kind];
  return (
    <span className={clsx("file-icon", `file-icon--${kind}`, size !== "md" && `file-icon--${size}`, className)} aria-hidden>
      <Glyph />
    </span>
  );
}
