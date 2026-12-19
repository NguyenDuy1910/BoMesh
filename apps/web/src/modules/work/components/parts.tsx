"use client";

import { ItemIcon, StatusChip } from "@/components/ui";
import type { Schema } from "@/lib/api/client";
import { spaceColor } from "@/modules/spaces";

import { kindMeta } from "../kinds";
import { workStatus, type Artifact } from "../model";

/** Kind tile (preview `tile(w, size)`). */
export function WorkTile({ kind, size }: { kind: string | undefined; size?: "sm" | "md" }) {
  const meta = kindMeta(kind);
  return <ItemIcon icon={meta.icon} tone={meta.tone} size={size} />;
}

/** Work status (preview `statusChip(w)`); nothing for generated work that needs no action. */
export function WorkStatusChip({ artifact, staffQuiz }: { artifact: Artifact; staffQuiz?: boolean }) {
  const s = workStatus(artifact, { staffQuiz });
  return s ? <StatusChip label={s.label} tone={s.tone} variant={s.variant} live={s.live} dot /> : null;
}

/** Space name with its colour dot (preview `spaceTag(sp)`). */
export function SpaceTag({ space }: { space: Schema<"Space"> }) {
  return (
    <span className="work-space">
      <span className="space-dot" style={{ background: spaceColor(space) }} aria-hidden />
      <span className="truncate" translate="no">
        {space.displayName}
      </span>
    </span>
  );
}
