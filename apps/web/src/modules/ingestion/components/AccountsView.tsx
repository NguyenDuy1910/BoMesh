"use client";

import { Button, Spinner } from "@heroui/react";
import { useMemo, useState } from "react";

import { AppIcon, confirm, DataTable, EmptyState, Gate, SkeletonRows, StatusChip, toast, type DataTableColumn, type RowAction } from "@/components/ui";
import { KeyIcon, LogInIcon, PlugIcon, PlusIcon, RefreshIcon, TrashIcon } from "@/components/ui/icons";
import { ingestionText } from "@/i18n/messages/ingestion";
import { errorMessage } from "@/lib/api/client";
import { plural, rel } from "@/lib/format";
import { serverText, useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";

import { deleteConnection, testConnection, type Connection } from "../api";
import { accountLabel, accountStatus, accountSub, appKey, appName, sourceName } from "../model";
import { openConnectAccount, openReconnect, openWizard } from "../overlays";
import { sourcesByConnection, useConnections, useInvalidateIngestion, useSources } from "../queries";
import { useParamState } from "./shared";

/**
 * Studio → Sources → Accounts (preview `X.acc.view`): the app sign-ins sources read with. Test, reconnect,
 * disconnect; ⋯ Add source with this account. Secrets are never shown; a token is sent once when connecting.
 */
export function AccountsView() {
  const { id, can } = useWorkspace();
  const t = useMessages(ingestionText);
  const { set } = useParamState();
  const connections = useConnections();
  const sources = useSources();
  const refresh = useInvalidateIngestion();
  const [checking, setChecking] = useState<ReadonlySet<string>>(new Set());
  const manage = can("connections.create");
  const canSources = can("sources.create");
  const used = useMemo(() => sourcesByConnection(sources.data), [sources.data]);
  /** Sources view searched for the account's sources. */
  const showSources = (c: Connection) => set({ view: null, q: accountLabel(c), status: null, source: null, page: null });

  async function test(c: Connection) {
    const name = c.name ?? "";
    if (checking.has(name)) return;
    setChecking((s) => new Set(s).add(name));
    try {
      const result = await testConnection(id, name);
      if (result.ok) toast(t.accounts.works({ name: accountLabel(c) }));
      else if (result.connection?.state === "REAUTHORIZATION_REQUIRED")
        toast(t.accounts.expired({ app: appName(c.connector) }), {
          tone: "danger",
          action: { label: t.common.reconnect, onPress: () => openReconnect(name) },
        });
      else toast(result.message ? serverText(result.message) : t.accounts.unreachable({ app: appName(c.connector) }), { tone: "danger" });
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    } finally {
      setChecking((s) => {
        const next = new Set(s);
        next.delete(name);
        return next;
      });
      refresh();
    }
  }

  async function disconnect(c: Connection) {
    const users = used.get(c.name ?? "") ?? [];
    if (users.length) {
      // The API keeps a connection while sources read through it (a source's account is fixed).
      const go = await confirm({
        title: t.common.disconnectTitle({ name: accountLabel(c) }),
        description: t.accounts.inUse({ names: users.map(sourceName).join(", "), count: users.length }),
        confirmLabel: t.accounts.showSources,
        tone: "accent",
      });
      if (go) showSources(c);
      return;
    }
    const ok = await confirm({ title: t.common.disconnectTitle({ name: accountLabel(c) }), description: t.accounts.stopUsing, confirmLabel: t.common.disconnect, tone: "danger" });
    if (!ok) return;
    try {
      await deleteConnection(id, c.name ?? "");
      toast(t.common.disconnected({ name: accountLabel(c) }));
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    } finally {
      refresh();
    }
  }

  const columns: DataTableColumn<Connection>[] = [
    {
      id: "account",
      header: t.common.account,
      primary: true,
      cell: (c) => (
        <div className="row gap-12">
          <AppIcon app={appKey(c.connector)} />
          <div className="stack src-min">
            <span className="cell-title truncate" translate="no">
              {accountLabel(c)}
            </span>
            <span className="cell-sub truncate" translate="no">
              {accountSub(c)}
            </span>
          </div>
        </div>
      ),
    },
    {
      id: "status",
      header: t.common.status,
      cell: (c) =>
        checking.has(c.name ?? "") ? (
          <span className="row gap-6 t-sm muted">
            <Spinner size="sm" />
            {t.accounts.checking}
          </span>
        ) : accountStatus(c) === "authorizing" ? (
          <StatusChip label={t.accounts.waitingSignIn} tone="accent" />
        ) : (
          <StatusChip kind="account" value={accountStatus(c)} />
        ),
    },
    {
      id: "used",
      header: t.accounts.usedBy,
      cell: (c) => {
        const n = used.get(c.name ?? "")?.length ?? 0;
        return n ? (
          <button type="button" className="link-button" onClick={() => showSources(c)}>
            {plural(n, "source")}
          </button>
        ) : (
          <span className="muted">{t.accounts.unused}</span>
        );
      },
    },
    { id: "checked", header: t.accounts.lastChecked, hideOnMobile: true, className: "muted", cell: (c) => rel(c.lastCheckTime ?? c.updateTime) },
  ];

  const menu = (c: Connection): RowAction[] => {
    const expired = c.state === "REAUTHORIZATION_REQUIRED";
    const reconnect: RowAction = { id: "reconnect", label: t.common.reconnect, icon: LogInIcon, onAction: () => openReconnect(c.name ?? "") };
    const testItem: RowAction = { id: "test", label: t.accounts.test, icon: RefreshIcon, isDisabled: c.state !== "ACTIVE" || checking.has(c.name ?? ""), onAction: () => void test(c) };
    return [
      ...(expired ? [reconnect, testItem] : [testItem, reconnect]),
      ...(canSources
        ? [{ id: "source", label: t.accounts.addSourceWith, icon: PlugIcon, isDisabled: c.state !== "ACTIVE", onAction: () => openWizard({ connector: c.connector, connection: c.name }) }]
        : []),
      { id: "disconnect", label: t.common.disconnect, icon: TrashIcon, danger: true, onAction: () => void disconnect(c) },
    ];
  };

  const none = (
    <EmptyState
      icon={KeyIcon}
      title={t.accounts.empty}
      description={t.accounts.emptyDesc}
      boxed
      actions={
        canSources ? (
          <Button variant="primary" onPress={() => openWizard()}>
            <PlusIcon className="i" aria-hidden />
            {t.common.addSource}
          </Button>
        ) : undefined
      }
    />
  );

  return (
    <Gate query={connections} skeleton={<SkeletonRows rows={3} />} isEmpty={(d) => d.length === 0} empty={none}>
      {(data) => (
        <>
          {manage ? (
            <div className="toolbar">
              <div className="toolbar__end">
                <Button variant="ghost" size="sm" onPress={() => openConnectAccount()}>
                  <PlusIcon className="i" aria-hidden />
                  {t.accounts.connect}
                </Button>
              </div>
            </div>
          ) : null}
          <DataTable label={t.accounts.label} rows={data} columns={columns} getRowId={(c) => c.name ?? ""} rowActions={manage ? menu : undefined} actionsClassName="src-actions" />
        </>
      )}
    </Gate>
  );
}
