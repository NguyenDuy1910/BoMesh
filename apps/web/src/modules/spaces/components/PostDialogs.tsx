"use client";

import { Button, FieldError, Input, Label, TextArea, TextField } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { SwitchRow, toast } from "@/components/ui";
import { CalendarPlusIcon, CheckIcon, MegaphoneIcon, PencilIcon, PlusIcon, SendIcon } from "@/components/ui/icons";
import { spacesText } from "@/i18n/messages/spaces";
import { errorMessage } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { KnowledgeModal } from "@/modules/knowledge/components/KnowledgeModal";

import { createAnnouncement, createSpaceEvent, updateAnnouncement, updateSpaceEvent, type Announcement, type SpaceEvent } from "../api";
import { invalidateSpaces } from "../queries";
import type { Space } from "../types";

/** Post or edit an announcement (preview `M['sp-ann']`). */
export function AnnouncementDialog({ space, announcement, onClose }: { space: Space; announcement?: Announcement; onClose: () => void }) {
  const t = useMessages(spacesText);
  const { id: ws } = useWorkspace();
  const qc = useQueryClient();
  const [title, setTitle] = useState(announcement?.title ?? "");
  const [text, setText] = useState(announcement?.body ?? "");
  const [pinned, setPinned] = useState(!!announcement?.pinned);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const error = tried && !title.trim() ? t.common.enterTitle : "";

  async function save() {
    setTried(true);
    if (!title.trim()) return;
    setBusy(true);
    try {
      const data = { title: title.trim(), body: text.trim(), pinned };
      if (announcement?.name) await updateAnnouncement(announcement.name, { ...data, etag: announcement.etag }, ["title", "body", "pinned"]);
      else await createAnnouncement(ws, space.name ?? "", data);
      void invalidateSpaces(qc, ws);
      onClose();
      toast(announcement ? t.posts.announcementUpdated : t.posts.posted({ name: space.displayName ?? "" }));
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
      setBusy(false);
    }
  }

  return (
    <KnowledgeModal
      isOpen
      onClose={onClose}
      guard={busy}
      icon={announcement ? PencilIcon : MegaphoneIcon}
      title={announcement ? t.posts.editAnnouncement : t.common.postAnnouncement}
      description={announcement ? t.posts.editAnnouncementDesc : t.posts.newAnnouncementDesc({ name: space.displayName ?? "" })}
      footer={
        <>
          <Button variant="ghost" onPress={onClose} isDisabled={busy}>
            {t.common.cancel}
          </Button>
          <Button variant="primary" onPress={() => void save()} isPending={busy}>
            {announcement ? <CheckIcon aria-hidden /> : <SendIcon aria-hidden />}
            {announcement ? t.common.saveChanges : t.common.postAnnouncement}
          </Button>
        </>
      }
    >
      <div className="stack gap-16">
        <TextField value={title} onChange={setTitle} isRequired isInvalid={!!error} maxLength={100} autoFocus>
          <Label>{t.common.title}</Label>
          <Input placeholder={t.posts.announcementPlaceholder} />
          <FieldError>{error}</FieldError>
        </TextField>
        <TextField value={text} onChange={setText} maxLength={1000}>
          <Label>
            {t.posts.message} <span className="label__opt">{t.common.optional}</span>
          </Label>
          <TextArea rows={4} placeholder={t.posts.messagePlaceholder} />
        </TextField>
        <SwitchRow
          title={t.common.pinToTop}
          description={t.posts.pinDesc}
          isSelected={pinned}
          onChange={setPinned}
          isDisabled={busy}
        />
      </div>
    </KnowledgeModal>
  );
}

/** `datetime-local` value for an ISO time (local clock). */
function localValue(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Add or edit a space event; events feed Up next for members (SpaceEvent). */
export function EventDialog({ space, event, onClose }: { space: Space; event?: SpaceEvent; onClose: () => void }) {
  const t = useMessages(spacesText);
  const { id: ws } = useWorkspace();
  const qc = useQueryClient();
  const [title, setTitle] = useState(event?.title ?? "");
  const [start, setStart] = useState(localValue(event?.startTime));
  const [end, setEnd] = useState(localValue(event?.endTime));
  const [location, setLocation] = useState(event?.location ?? "");
  const [desc, setDesc] = useState(event?.description ?? "");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const titleError = tried && !title.trim() ? t.common.enterTitle : "";
  const startError = tried && !start ? t.posts.startRequired : "";
  const endError = start && end && end < start ? t.posts.endBeforeStart : "";

  async function save() {
    setTried(true);
    if (!title.trim() || !start || endError) return;
    setBusy(true);
    try {
      const data: SpaceEvent = {
        title: title.trim(),
        startTime: new Date(start).toISOString(),
        endTime: end ? new Date(end).toISOString() : undefined,
        location: location.trim() || undefined,
        description: desc.trim() || undefined,
      };
      if (event?.name) await updateSpaceEvent(event.name, { ...data, etag: event.etag }, ["title", "startTime", "endTime", "location", "description"]);
      else await createSpaceEvent(ws, space.name ?? "", data);
      void invalidateSpaces(qc, ws);
      onClose();
      toast(event ? t.posts.eventUpdated : t.posts.eventAdded);
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
      setBusy(false);
    }
  }

  return (
    <KnowledgeModal
      isOpen
      onClose={onClose}
      guard={busy}
      icon={event ? PencilIcon : CalendarPlusIcon}
      title={event ? t.posts.editEvent : t.common.addEvent}
      description={event ? undefined : t.posts.newEventDesc({ name: space.displayName ?? "" })}
      footer={
        <>
          <Button variant="ghost" onPress={onClose} isDisabled={busy}>
            {t.common.cancel}
          </Button>
          <Button variant="primary" onPress={() => void save()} isPending={busy}>
            {event ? <CheckIcon aria-hidden /> : <PlusIcon aria-hidden />}
            {event ? t.common.saveChanges : t.common.addEvent}
          </Button>
        </>
      }
    >
      <div className="stack gap-16">
        <TextField value={title} onChange={setTitle} isRequired isInvalid={!!titleError} maxLength={300} autoFocus>
          <Label>{t.common.title}</Label>
          <Input placeholder={t.posts.eventPlaceholder} />
          <FieldError>{titleError}</FieldError>
        </TextField>
        <div className="sp-create-row">
          <TextField value={start} onChange={setStart} isRequired isInvalid={!!startError}>
            <Label>{t.posts.start}</Label>
            <Input type="datetime-local" />
            <FieldError>{startError}</FieldError>
          </TextField>
          <TextField value={end} onChange={setEnd} isInvalid={!!endError}>
            <Label>
              {t.posts.end} <span className="label__opt">{t.common.optional}</span>
            </Label>
            <Input type="datetime-local" />
            <FieldError>{endError}</FieldError>
          </TextField>
        </div>
        <TextField value={location} onChange={setLocation} maxLength={120}>
          <Label>
            {t.posts.location} <span className="label__opt">{t.common.optional}</span>
          </Label>
          <Input placeholder={t.posts.locationPlaceholder} />
        </TextField>
        <TextField value={desc} onChange={setDesc} maxLength={1000}>
          <Label>
            {t.common.details} <span className="label__opt">{t.common.optional}</span>
          </Label>
          <TextArea rows={3} />
        </TextField>
      </div>
    </KnowledgeModal>
  );
}
