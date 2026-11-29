"use client";

import { StatusChip } from "@/components/ui/StatusChip";
import { useMessages } from "@/lib/i18n";

import { TRUST, trustOf, type Resource } from "../model";
import { useMember } from "../queries";

/** The trust note with the verifier's name resolved ("Verified by Lan on 3 Nov 2026 · next review …"). */
export function useTrust(resource: Resource) {
  const verifier = useMember(resource.trust.state === "verified" || resource.trust.state === "review" ? resource.trust.verifier : null);
  return verifier.data?.displayName ? trustOf(resource.item, { personal: resource.isPersonal, verifierName: verifier.data.displayName }) : resource.trust;
}

export interface TrustChipProps {
  resource: Resource;
  /** Lists: hide "Not verified" (details show it). */
  quiet?: boolean;
  size?: "sm" | "md" | "lg";
}

/** Trust chip (preview `X.res.trustChip`): Verified · Re-verification due · Not verified; nothing for personal files. */
export function TrustChip({ resource, quiet = false, size = "sm" }: TrustChipProps) {
  const trust = useTrust(resource);
  const verification = useMessages().state.verification;
  if (trust.state === "personal" || (quiet && trust.state === "unverified")) return null;
  const meta = TRUST[trust.state];
  const text = verification[trust.state];
  return <StatusChip label={text.label} tone={meta.tone} icon={meta.icon} size={size} tooltip={trust.note || text.desc} />;
}
