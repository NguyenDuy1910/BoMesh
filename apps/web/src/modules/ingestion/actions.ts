"use client";

import { confirm, toast } from "@/components/ui";
import { ingestionText } from "@/i18n/messages/ingestion";
import { errorMessage } from "@/lib/api/client";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import { createSync, deleteSource, pauseSource, processWaiting, resumeSource, updateSource, type Connection, type PublishingPolicy, type Source, type Sync } from "./api";
import { appName, sourceName, sourceStatus } from "./model";
import { openReconnect } from "./overlays";
import { useInvalidateIngestion } from "./queries";
import { draftText, scheduleFor, type ScheduleDraft } from "./schedule";

/**
 * Source actions shared by the table rows, the alerts and the drawers: each
 * calls the API, refreshes ingestion data, then toasts (Undo where the API can
 * reverse it).
 */
export interface SourceActions {
  syncNow: (source: Source) => Promise<Sync | null>;
  togglePause: (source: Source) => Promise<void>;
  disconnect: (source: Source, collectionName: string | undefined) => Promise<boolean>;
  process: (source: Source) => Promise<void>;
  setPolicy: (source: Source, policy: PublishingPolicy) => Promise<void>;
  saveSchedule: (source: Source, draft: ScheduleDraft) => Promise<boolean>;
}

export function useSourceActions(connections: ReadonlyMap<string, Connection>): SourceActions {
  const { id } = useWorkspace();
  const refresh = useInvalidateIngestion();
  const t = useMessages(ingestionText);

  const fail = (error: unknown) => toast(errorMessage(error), { tone: "danger" });

  /** Starts a MANUAL sync; an expired account opens Reconnect instead. Returns the new sync. */
  async function syncNow(source: Source): Promise<Sync | null> {
    const connection = connections.get(source.connection);
    if (connection && connection.state !== "ACTIVE") {
      openReconnect(source.connection);
      return null;
    }
    if (sourceStatus(source) === "syncing") {
      toast(t.actions.alreadySyncing({ name: sourceName(source) }), { tone: "accent" });
      return null;
    }
    try {
      const sync = await createSync(id, source.name ?? "");
      toast(t.actions.syncing({ name: sourceName(source) }), { tone: "accent" });
      return sync;
    } catch (error) {
      fail(error);
      return null;
    } finally {
      refresh();
    }
  }

  async function pause(source: Source) {
    try {
      await pauseSource(id, source.name ?? "");
      toast(t.actions.paused({ name: sourceName(source) }), {
        undo: () => {
          resumeSource(id, source.name ?? "").then(refresh, fail);
        },
      });
    } catch (error) {
      fail(error);
    } finally {
      refresh();
    }
  }

  async function resume(source: Source) {
    try {
      const resumed = await resumeSource(id, source.name ?? "");
      if (resumed.state === "REAUTHORIZATION_REQUIRED") {
        toast(t.actions.resumedReconnect({ name: sourceName(source), app: appName(connections.get(source.connection)?.connector) }), { tone: "accent" });
      } else toast(t.actions.resumed({ name: sourceName(source) }));
    } catch (error) {
      fail(error);
    } finally {
      refresh();
    }
  }

  const togglePause = (source: Source) => (source.state === "PAUSED" ? resume(source) : pause(source));

  async function disconnect(source: Source, collectionName: string | undefined): Promise<boolean> {
    const ok = await confirm({
      title: t.common.disconnectTitle({ name: sourceName(source) }),
      description: t.actions.disconnectDesc({ collection: collectionName }),
      confirmLabel: t.common.disconnect,
      tone: "danger",
    });
    if (!ok) return false;
    try {
      await deleteSource(id, source.name ?? "");
      toast(t.common.disconnected({ name: sourceName(source) }));
      return true;
    } catch (error) {
      fail(error);
      return false;
    } finally {
      refresh();
    }
  }

  /** Processes what the source left waiting (one ingestion run over its PENDING or OUTDATED documents); never publishes. */
  async function process(source: Source) {
    const count = source.pendingDocumentCount ?? 0;
    if (!count) {
      toast(t.actions.nothingWaiting, { tone: "accent" });
      return;
    }
    try {
      await processWaiting(id, source.name ?? "");
      toast(t.actions.processing({ count, name: sourceName(source) }));
    } catch (error) {
      fail(error);
    } finally {
      refresh();
    }
  }

  async function setPolicy(source: Source, policy: PublishingPolicy) {
    const before = source.publishingPolicy ?? "REVIEW_FIRST";
    if (before === policy) return;
    try {
      const updated = await updateSource(id, source, { publishingPolicy: policy }, ["publishingPolicy"]);
      toast(policy === "REVIEW_FIRST" ? t.actions.policyReview({ name: sourceName(source) }) : t.actions.policyAuto({ name: sourceName(source) }), {
        undo: () => {
          updateSource(id, updated, { publishingPolicy: before }, ["publishingPolicy"]).then(refresh, fail);
        },
      });
    } catch (error) {
      fail(error);
    } finally {
      refresh();
    }
  }

  async function saveSchedule(source: Source, draft: ScheduleDraft): Promise<boolean> {
    try {
      await updateSource(id, source, { schedule: scheduleFor(draft) }, ["schedule"]);
      toast(t.actions.scheduleSaved({ schedule: draftText(draft) }));
      return true;
    } catch (error) {
      fail(error);
      return false;
    } finally {
      refresh();
    }
  }

  return { syncNow, togglePause, disconnect, process, setPolicy, saveSchedule };
}
