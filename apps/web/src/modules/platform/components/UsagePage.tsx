"use client";

import { Button } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { AdminHeader, AdminSkeleton, Block } from "@/components/admin";
import { ErrorState, Page, toast } from "@/components/ui";
import { DownloadIcon, RefreshIcon } from "@/components/ui/icons";
import { aiUsageText } from "@/i18n/messages/ai-usage";
import { platformText } from "@/i18n/messages/platform";
import { errorMessage } from "@/lib/api/client";
import { fmtDate } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { refreshAiProvider } from "@/modules/ai-usage/api";
import { ProviderCard } from "@/modules/ai-usage/components/ProviderCard";
import { PurposeSplit, TokensByDay } from "@/modules/ai-usage/components/UsagePanels";
import { byUrgency } from "@/modules/ai-usage/model";
import { aiUsageKeys, useAiProviders, useAiSummary } from "@/modules/ai-usage/queries";

import { exportUsage } from "../api";
import { openDownload, useUrlState } from "./shared";
import { WorkspaceDrawer } from "./WorkspaceDrawer";
import { WorkspaceUseTable } from "./WorkspaceUseTable";

/** Platform › AI usage (preview `P.pUsage`, docs/ADMIN.md): each provider in its own API's figures, the month's split, every workspace and its limit. */
export function UsagePage() {
  const t = useMessages(aiUsageText);
  const p = useMessages(platformText);
  const url = useUrlState();
  const client = useQueryClient();
  const summary = useAiSummary();
  const providers = useAiProviders();
  const [busy, setBusy] = useState<"" | "export" | "refresh">("");

  const run = async (what: "export" | "refresh", work: () => Promise<string>) => {
    setBusy(what);
    try {
      toast(await work());
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    } finally {
      setBusy("");
    }
  };
  const refresh = () =>
    run("refresh", async () => {
      const asked = await Promise.allSettled((providers.data ?? []).map((x) => refreshAiProvider(x.name ?? "")));
      await Promise.all([client.invalidateQueries({ queryKey: aiUsageKeys.providers }), client.invalidateQueries({ queryKey: aiUsageKeys.summary })]);
      const refused = asked.find((x) => x.status === "rejected");
      if (refused) throw refused.reason;
      return t.platform.refreshed;
    });
  const exportCsv = () =>
    run("export", async () => {
      openDownload(await exportUsage("P30D"));
      return p.usage.saved("30");
    });

  return (
    <Page width="admin">
      <AdminHeader
        title={t.title}
        meta={summary.data ? t.period(fmtDate(summary.data.resetTime)) : " "}
        actions={
          <>
            <Button variant="tertiary" isPending={busy === "export"} isDisabled={Boolean(busy) || !summary.data} onPress={() => void exportCsv()}>
              <DownloadIcon className="i" aria-hidden />
              {p.shared.exportCsv}
            </Button>
            <Button variant="tertiary" isPending={busy === "refresh"} isDisabled={Boolean(busy) || !providers.data} onPress={() => void refresh()}>
              <RefreshIcon className="i" aria-hidden />
              {t.platform.refresh}
            </Button>
          </>
        }
      />
      {providers.isError ? (
        <ErrorState title={t.loadFailed} error={providers.error} onRetry={() => void providers.refetch()} />
      ) : providers.data ? (
        <div className="adm-row adm-row--third adm-row--first">
          {byUrgency(providers.data).map((x) => (
            <ProviderCard key={x.name} provider={x} />
          ))}
        </div>
      ) : (
        <AdminSkeleton stats={false} row="adm-row--third adm-row--first adm-skel--cards" />
      )}
      {/* The cards above are as tall as what they say: what follows waits for them, so it never moves. */}
      {providers.isPending ? null : summary.isError ? (
        <div className="mt-16">
          <ErrorState title={t.loadFailed} error={summary.error} onRetry={() => void summary.refetch()} />
        </div>
      ) : summary.data ? (
        <>
          <div className="adm-row adm-row--main">
            <TokensByDay daily={summary.data.dailyUsages ?? []} resetTime={summary.data.resetTime} />
            <PurposeSplit purposes={summary.data.purposeUsages ?? []} />
          </div>
          <Block title={t.platform.topWorkspaces}>
            <WorkspaceUseTable rows={summary.data.workspaceUsages ?? []} onOpen={(id) => url.set({ open: id })} />
          </Block>
        </>
      ) : (
        <AdminSkeleton stats={false} />
      )}
      <WorkspaceDrawer workspaceId={url.get("open") || null} onClose={() => url.set({ open: null })} />
    </Page>
  );
}
