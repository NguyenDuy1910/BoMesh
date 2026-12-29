"use client";

import { Button, Description, FieldError, Input, Label, Modal, TextField } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { AdminHeader } from "@/components/admin";
import {
  AppIcon,
  appOf,
  EmptyState,
  ErrorState,
  Gate,
  KeyValue,
  List,
  ListItem,
  Page,
  Section,
  SkeletonCards,
  SkeletonRows,
  StatusChip,
  SwitchRow,
  toast,
  WorkspaceMark,
} from "@/components/ui";
import { ChevronRightIcon, PlugIcon } from "@/components/ui/icons";
import { platformText } from "@/i18n/messages/platform";
import { errorMessage } from "@/lib/api/client";
import { fmtDate, plural } from "@/lib/format";
import { serverText, useMessages } from "@/lib/i18n";

import { disableConnector, enableConnector, listConnectorRequests, updateConnectorOauth, type Connector } from "../api";
import { connectorApp, connectorStatus, lastSegment } from "../model";
import { pk, useConnectors, useInvalidatePlatform, useIsPlatformAdmin, usePlatformWorkspaces } from "../queries";
import { PlatformDrawer, useUrlState } from "./shared";
import { WorkspaceDrawer } from "./WorkspaceDrawer";

/** The built-in upload "connector": every workspace has it; it isn't in the connector catalog. */
const UPLOAD = "upload";

/** On/off is reversible (documents stay searchable): at once, with Undo (preview `setConnector`). */
function useConnectorToggle() {
  const t = useMessages(platformText).connectors;
  const invalidate = useInvalidatePlatform();
  return async (c: Connector) => {
    const on = c.state !== "ACTIVE";
    const name = c.displayName ?? "";
    try {
      const updated = await (on ? enableConnector(c) : disableConnector(c));
      await invalidate(pk.connectors);
      toast(on ? t.enabled(name) : t.disabled(name), {
        undo: () =>
          void (on ? disableConnector(updated) : enableConnector(updated))
            .then(() => invalidate(pk.connectors))
            .catch((error: unknown) => toast(errorMessage(error), { tone: "danger" })),
      });
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    }
  };
}

/** Shared OAuth client: client ID and a write-only secret. */
function OauthClientForm({ connector }: { connector: Connector }) {
  const t = useMessages(platformText).connectors;
  const invalidate = useInvalidatePlatform();
  const [clientId, setClientId] = useState(connector.oauthClient?.clientId ?? "");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [idError, setIdError] = useState<string>();
  const dirty = clientId.trim() !== (connector.oauthClient?.clientId ?? "") || secret.trim() !== "";
  const save = async () => {
    if (!clientId.trim()) {
      setIdError(t.clientIdMissing);
      return;
    }
    setBusy(true);
    try {
      await updateConnectorOauth(connector, clientId, secret);
      await invalidate(pk.connectors);
      setSecret("");
      toast(t.signInSaved(connector.displayName ?? ""));
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack gap-16">
      <TextField
        fullWidth
        value={clientId}
        onChange={(v) => {
          setClientId(v);
          setIdError(undefined);
        }}
        isInvalid={Boolean(idError)}
      >
        <Label>Client ID</Label>
        <Input className="mono" spellCheck={false} autoComplete="off" />
        <FieldError>{idError}</FieldError>
      </TextField>
      <TextField fullWidth value={secret} onChange={setSecret} type="password">
        <Label>Client secret</Label>
        <Input autoComplete="new-password" placeholder={connector.oauthClient?.secretConfigured ? "••••••••" : ""} />
        <Description>{connector.oauthClient?.secretConfigured ? t.secretStored : t.secretRequired}</Description>
      </TextField>
      {dirty ? (
        <div className="row gap-8">
          <Button variant="primary" size="sm" isPending={busy} onPress={() => void save()}>
            {t.saveSignIn}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            isDisabled={busy}
            onPress={() => {
              setClientId(connector.oauthClient?.clientId ?? "");
              setSecret("");
              setIdError(undefined);
            }}
          >
            {t.discard}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Preview `DR['pf-con']`: status, sign-in method, usage and the "Available to workspaces" switch (+ OAuth client). */
function ConnectorDrawer({ connectorId, connectors, onClose }: { connectorId: string | null; connectors: readonly Connector[] | undefined; onClose: () => void }) {
  const t = useMessages(platformText);
  const isAdmin = useIsPlatformAdmin();
  const toggle = useConnectorToggle();
  if (!connectorId) return <PlatformDrawer isOpen={false} onClose={onClose} title="">{null}</PlatformDrawer>;

  if (connectorId === UPLOAD) {
    return (
      <PlatformDrawer isOpen onClose={onClose} lead={<AppIcon app="upload" size="lg" />} title={t.connectors.upload} description={t.connectors.uploadDescription}>
        <div className="drawer__section">
          <KeyValue pairs={[[t.shared.status, <StatusChip key="s" kind="connector" value="builtin" />]]} />
        </div>
        <div className="drawer__section">
          <SwitchRow title={t.connectors.available} description={t.connectors.uploadAlwaysOn} isSelected isDisabled onChange={() => undefined} />
        </div>
      </PlatformDrawer>
    );
  }

  const c = connectors?.find((x) => lastSegment(x.name) === connectorId);
  if (!c) {
    return (
      <PlatformDrawer isOpen onClose={onClose} title={connectors ? t.connectors.notFound : t.connectors.loading}>
        {connectors ? null : <SkeletonRows rows={3} />}
      </PlatformDrawer>
    );
  }
  const on = c.state === "ACTIVE";
  const usedBy = c.workspaceCount ?? 0;
  return (
    <PlatformDrawer isOpen onClose={onClose} lead={<AppIcon app={connectorApp(c.name)} size="lg" />} title={c.displayName} description={c.description ? serverText(c.description) : undefined}>
      <div className="drawer__section">
        <KeyValue
          pairs={[
            [t.shared.status, <StatusChip key="s" kind="connector" value={connectorStatus(c.state)} />],
            c.authenticationType && c.authenticationType !== "NONE" && [t.connectors.signInMethod, t.authMethod[c.authenticationType]],
            [t.connectors.usedBy, plural(usedBy, "workspace")],
          ]}
        />
      </div>
      <div className="drawer__section">
        <SwitchRow
          title={t.connectors.available}
          description={on ? t.connectors.availableOn : t.connectors.availableOff(usedBy)}
          isSelected={on}
          isDisabled={!isAdmin}
          onChange={() => void toggle(c)}
        />
      </div>
      {isAdmin && c.authenticationType === "OAUTH" ? (
        <div className="drawer__section">
          <h3 className="drawer__section-title">{t.connectors.signInClient}</h3>
          <OauthClientForm key={c.etag} connector={c} />
        </div>
      ) : null}
    </PlatformDrawer>
  );
}

/** Preview `M['pf-con-demand']`: workspaces that asked for a connector this deployment doesn't have. */
function DemandDialog({ connector, onClose, onOpenWorkspace }: { connector: Connector | null; onClose: () => void; onOpenWorkspace: (id: string) => void }) {
  const t = useMessages(platformText);
  const workspaces = usePlatformWorkspaces();
  const requests = useQuery({
    queryKey: ["platform", "connector-requests", connector?.name],
    queryFn: () => listConnectorRequests(connector as Connector, workspaces.data ?? []),
    enabled: Boolean(connector && workspaces.data),
  });
  const byId = new Map((workspaces.data ?? []).map((w) => [lastSegment(w.name), w]));
  const count = requests.data?.length ?? connector?.requestCount ?? 0;
  return (
    <Modal.Backdrop isOpen={Boolean(connector)} onOpenChange={(open) => !open && onClose()}>
      <Modal.Container size="md" scroll="inside">
        <Modal.Dialog>
          <Modal.CloseTrigger aria-label={t.shared.close} />
          <Modal.Header>
            <div className="row gap-12">
              <Modal.Icon className="modal__icon--default" aria-hidden>
                {appOf(connectorApp(connector?.name))?.glyph(20) ?? <PlugIcon className="i" />}
              </Modal.Icon>
              <div className="grow">
                <Modal.Heading>{t.connectors.demandTitle(connector?.displayName ?? "")}</Modal.Heading>
                <p className="modal__description">{t.connectors.demandDescription(count)}</p>
              </div>
            </div>
          </Modal.Header>
          <Modal.Body>
            {requests.isError ? (
              <ErrorState error={requests.error} onRetry={requests.refetch} compact />
            ) : !requests.data ? (
              <SkeletonRows rows={3} />
            ) : requests.data.length ? (
              <List>
                {requests.data.map(({ workspaceId, request }) => {
                  const w = byId.get(workspaceId);
                  return (
                    <ListItem
                      key={request.name}
                      lead={<WorkspaceMark name={w?.displayName ?? "?"} logo={w?.logoUri} size={28} />}
                      title={<span translate="no">{w?.displayName ?? t.shared.removedWorkspace}</span>}
                      label={w?.displayName}
                      description={request.title || t.connectors.askedForIt}
                      meta={fmtDate(request.createTime)}
                      actions={w ? <ChevronRightIcon className="i i-sm muted" aria-hidden /> : undefined}
                      onPress={w ? () => onOpenWorkspace(workspaceId) : undefined}
                    />
                  );
                })}
              </List>
            ) : (
              <EmptyState icon={PlugIcon} title={t.connectors.noRequestsTitle} description={t.connectors.noRequestsDescription} compact />
            )}
          </Modal.Body>
          <Modal.Footer>
            <span className="modal__footer-start t-xs muted">{t.connectors.demandFootnote}</span>
            <Button slot="close" variant="primary">
              {t.connectors.done}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

/** One card pattern for every connector: the whole card opens its drawer (or, for requested ones, who asked). */
function ConnectorCard({ app, name, status, foot, onPress }: { app: string; name: ReactNode; status: ReactNode; foot: string; onPress: () => void }) {
  return (
    <button type="button" className="card card--action pf-con" onClick={onPress}>
      <span className="row gap-12 pf-con__head">
        <AppIcon app={app} size="lg" />
        <span className="stack gap-4 grow">
          <span className="card__title truncate">{name}</span>
          <span className="pf-con__sub">{status}</span>
        </span>
        <ChevronRightIcon className="i pf-con__chev" aria-hidden />
      </span>
      <span className="pf-con__foot t-sm muted">{foot}</span>
    </button>
  );
}

/** Preview `P.pConnectors`: available connectors (incl. built-in upload), then the requested ones. */
export function ConnectorsPage() {
  const m = useMessages();
  const t = useMessages(platformText);
  const url = useUrlState();
  const connectors = useConnectors();
  const [demand, setDemand] = useState<Connector | null>(null);

  return (
    <Page width="admin">
      <AdminHeader title={m.nav.connectors} />
      <Gate
        query={connectors}
        skeleton={<SkeletonCards cards={6} />}
        isEmpty={(data) => data.length === 0}
        empty={<EmptyState icon={PlugIcon} title={t.connectors.emptyTitle} description={t.connectors.emptyDescription} boxed />}
      >
        {(all) => {
          const available = all.filter((c) => c.state !== "UNSUPPORTED");
          const asked = all.filter((c) => c.state === "UNSUPPORTED").sort((a, b) => (b.requestCount ?? 0) - (a.requestCount ?? 0));
          return (
            <>
              <Section title={t.connectors.available} description={t.connectors.availableDescription}>
                <div className="grid cols-3">
                  <ConnectorCard
                    app="upload"
                    name={t.connectors.upload}
                    status={<StatusChip kind="connector" value="builtin" />}
                    foot={t.connectors.alwaysOn}
                    onPress={() => url.set({ open: UPLOAD })}
                  />
                  {available.map((c) => (
                    <ConnectorCard
                      key={c.name}
                      app={connectorApp(c.name)}
                      name={c.displayName}
                      status={<StatusChip kind="connector" value={connectorStatus(c.state)} />}
                      foot={c.state === "DISABLED" ? t.connectors.cantConnect : t.connectors.inUse(c.workspaceCount ?? 0)}
                      onPress={() => url.set({ open: lastSegment(c.name) })}
                    />
                  ))}
                </div>
              </Section>
              {asked.length ? (
                <Section title={t.connectors.requested} description={t.connectors.requestedDescription}>
                  <div className="grid cols-3">
                    {asked.map((c) => (
                      <ConnectorCard
                        key={c.name}
                        app={connectorApp(c.name)}
                        name={c.displayName}
                        status={<StatusChip kind="connector" value="unavailable" />}
                        foot={t.connectors.requestedBy(c.requestCount ?? 0)}
                        onPress={() => setDemand(c)}
                      />
                    ))}
                  </div>
                </Section>
              ) : null}
            </>
          );
        }}
      </Gate>
      <ConnectorDrawer connectorId={url.get("open") || null} connectors={connectors.data} onClose={() => url.set({ open: null })} />
      <DemandDialog
        connector={demand}
        onClose={() => setDemand(null)}
        onOpenWorkspace={(id) => {
          setDemand(null);
          url.set({ workspace: id });
        }}
      />
      <WorkspaceDrawer workspaceId={url.get("workspace") || null} onClose={() => url.set({ workspace: null })} />
    </Page>
  );
}
