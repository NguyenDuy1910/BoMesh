"use client";

import dynamic from "next/dynamic";

import { useIngestionOverlay, useIsDialogHost } from "../overlays";

// Opened by a button on Studio, a collection and Overview: their code loads on first open, not with those pages.
const ConnectWizard = dynamic(() => import("./ConnectWizard").then((m) => m.ConnectWizard), { ssr: false });
const ConnectAccountDialog = dynamic(() => import("./AccountDialogs").then((m) => m.ConnectAccountDialog), { ssr: false });
const ReconnectDialog = dynamic(() => import("./AccountDialogs").then((m) => m.ReconnectDialog), { ssr: false });

/** Renders the open ingestion dialog (Add source wizard, Connect account, Reconnect); only the first mounted instance draws it. */
export function IngestionDialogs() {
  const overlay = useIngestionOverlay();
  const host = useIsDialogHost();
  if (!overlay || !host) return null;
  if (overlay.kind === "wizard") return <ConnectWizard options={overlay.options} />;
  if (overlay.kind === "connect") return <ConnectAccountDialog connector={overlay.options.connector} />;
  return <ReconnectDialog connection={overlay.connection} />;
}
