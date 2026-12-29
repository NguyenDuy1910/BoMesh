"use client";

import { Button, Dropdown, Header, Label, Separator } from "@heroui/react";

import { artifactsText } from "@/i18n/messages/artifacts";
import { errorMessage } from "@/lib/api/client";
import { relInline } from "@/lib/format";
import { textOf, useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { toast } from "@/components/ui";
import {
  BookIcon,
  CheckIcon,
  ChevronDownIcon,
  DownloadIcon,
  FileBlankIcon,
  FileTextIcon,
  GitCompareIcon,
  HistoryIcon,
  MessageIcon,
  MoreIcon,
  PencilIcon,
  TableIcon,
} from "@/components/ui/icons";

import { downloadArtifactMedia, exportArtifact, getRevision, saveFile, type Artifact } from "../api";
import { baseName, downloadOptions, fileNameOf, fileViewOf, type DownloadOption, type Version } from "../model";

const OPTION_ICON = { table: TableIcon, file: FileBlankIcon, "file-text": FileTextIcon } as const;

/** Downloads one version in one format (export, or the stored original). */
async function downloadVersion(workspace: string, artifact: Artifact, version: Version, latest: number, option: DownloadOption) {
  const name = `${baseName(fileNameOf(artifact))}.${option.ext}`;
  const t = textOf(artifactsText).download;
  try {
    let file;
    if (option.format !== "original") {
      file = await exportArtifact(workspace, artifact.name ?? "", option.format, { revision: version.name, fallbackName: name });
    } else if (version.n === latest) {
      file = await downloadArtifactMedia(workspace, artifact.name ?? "", name);
    } else {
      const uri = version.revision.snapshot?.contentUri ?? (await getRevision(workspace, artifact.name ?? "", version.n)).snapshot?.contentUri;
      if (!uri) throw new Error(t.versionFailed);
      const response = await fetch(uri);
      if (!response.ok) throw new Error(t.versionFailed);
      file = { blob: await response.blob(), fileName: name };
    }
    saveFile(file);
    toast(t.done({ file: file.fileName, n: version.n }));
  } catch (error) {
    toast(t.failed, { tone: "danger", description: errorMessage(error) });
  }
}

/** Download menu of a version (preview `wk-dl`). */
export function DownloadMenu({ artifact, version, latest }: { artifact: Artifact; version: Version | undefined; latest: number }) {
  const { id } = useWorkspace();
  const t = useMessages(artifactsText);
  const options = version ? downloadOptions(fileViewOf(version.mimeType || artifact.mimeType), version.mimeType || artifact.mimeType) : [];
  return (
    <Dropdown>
      <Button isIconOnly size="sm" variant="ghost" className="button--muted" aria-label={t.download.download} isDisabled={!version}>
        <DownloadIcon aria-hidden />
      </Button>
      <Dropdown.Popover placement="bottom end">
        <Dropdown.Menu aria-label={t.download.download} onAction={(key) => {
          const option = options.find((o) => o.id === key);
          if (option && version) void downloadVersion(id, artifact, version, latest, option);
        }}>
          <Dropdown.Section>
            <Header>{version ? t.versions.numbered(version.n) : null}</Header>
            {options.map((option) => {
              const Icon = OPTION_ICON[option.icon];
              return (
                <Dropdown.Item key={option.id} id={option.id} textValue={option.label}>
                  <Icon className="i" aria-hidden />
                  <Label>{option.label}</Label>
                  <span className="t-xs muted ms-auto">{option.meta}</span>
                </Dropdown.Item>
              );
            })}
          </Dropdown.Section>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** Version picker in the panel header (preview `wk-ver`). */
export function VersionMenu({
  versions,
  current,
  onPick,
  onCompare,
  onAll,
}: {
  versions: readonly Version[];
  current: Version;
  onPick: (n: number) => void;
  onCompare: () => void;
  onAll: () => void;
}) {
  const latest = versions.at(-1)?.n ?? current.n;
  const t = useMessages(artifactsText);
  return (
    <Dropdown>
      <Button size="sm" variant="outline" className="wk-ver" aria-label={t.versions.version}>
        <span>
          v{current.n}
          {current.n === latest ? t.versions.latestSuffix : ""}
        </span>
        <ChevronDownIcon aria-hidden />
      </Button>
      <Dropdown.Popover placement="bottom end" className="min-w-[260px]">
        <Dropdown.Menu
          aria-label={t.versions.versions}
          disabledKeys={current.n === 1 ? ["compare"] : []}
          onAction={(key) => {
            const k = String(key);
            if (k === "compare") onCompare();
            else if (k === "all") onAll();
            else onPick(Number(k.slice(1)));
          }}
        >
          <Dropdown.Section>
            <Header>{t.versions.versions}</Header>
            {[...versions].reverse().map((v) => (
              <Dropdown.Item key={v.n} id={`v${v.n}`} textValue={t.versions.numbered(v.n)}>
                <span className="stack grow" style={{ minWidth: 0 }}>
                  <Label>{t.versions.item({ n: v.n, latest: v.n === latest })}</Label>
                  <span className="t-xs muted truncate">{`${v.summary} · ${relInline(v.createTime)}`}</span>
                </span>
                {v.n === current.n ? <CheckIcon className="i i-sm" aria-label={t.versions.current} /> : null}
              </Dropdown.Item>
            ))}
          </Dropdown.Section>
          <Separator />
          <Dropdown.Item id="compare" textValue={t.versions.compare}>
            <GitCompareIcon className="i" aria-hidden />
            <Label>{t.versions.compare}</Label>
          </Dropdown.Item>
          <Dropdown.Item id="all" textValue={t.versions.all}>
            <HistoryIcon className="i" aria-hidden />
            <Label>{t.versions.all}</Label>
          </Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** The panel's ⋯ menu (preview `wk-file-more`). */
export function FileMoreMenu({
  canPublish,
  canSave,
  isOwner,
  inConversation,
  onPublish,
  onRename,
  onShowInConversation,
}: {
  canPublish: boolean;
  /** A shared collection to save into exists (My files already holds the file's copy). */
  canSave: boolean;
  /** Publish and rename are the owner's. */
  isOwner: boolean;
  inConversation: boolean;
  onPublish: () => void;
  onRename: () => void;
  onShowInConversation: () => void;
}) {
  const disabled = [canPublish ? null : "publish"].filter((k): k is string => !!k);
  const t = useMessages(artifactsText).more;
  return (
    <Dropdown>
      <Button isIconOnly size="sm" variant="ghost" className="button--muted" aria-label={t.more}>
        <MoreIcon aria-hidden />
      </Button>
      <Dropdown.Popover placement="bottom end">
        <Dropdown.Menu
          aria-label={t.more}
          disabledKeys={disabled}
          onAction={(key) => {
            if (key === "publish") onPublish();
            else if (key === "rename") onRename();
            else if (key === "show") onShowInConversation();
          }}
        >
          {isOwner && canSave ? (
            <Dropdown.Item id="publish" textValue={t.saveToKnowledge}>
              <BookIcon className="i" aria-hidden />
              <Label>{t.saveToKnowledge}</Label>
            </Dropdown.Item>
          ) : null}
          {isOwner ? (
            <Dropdown.Item id="rename" textValue={t.rename}>
              <PencilIcon className="i" aria-hidden />
              <Label>{t.rename}</Label>
            </Dropdown.Item>
          ) : null}
          {isOwner && inConversation ? <Separator /> : null}
          {inConversation ? (
            <Dropdown.Item id="show" textValue={t.showInConversation}>
              <MessageIcon className="i" aria-hidden />
              <Label>{t.showInConversation}</Label>
            </Dropdown.Item>
          ) : null}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}
