"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";

import { toast } from "@/components/ui";
import { errorMessage, resourceId } from "@/lib/api/client";
import { useWorkspace } from "@/lib/workspace";
import { cancelOperation } from "@/modules/artifacts/api";
import { artifactKeys } from "@/modules/artifacts/queries";

import { loadRecipe, type Artifact } from "./model";
import { useRunOperation, workKeys } from "./queries";

/**
 * Stops the run that makes `artifact` (CancelOperation); what it wrote stays. `stop` is undefined while there is no run
 * to stop, or its operation is not known yet.
 */
export function useStopWork(artifact: Artifact | undefined): { stop?: () => void; stopping: boolean } {
  const { id } = useWorkspace();
  const qc = useQueryClient();
  const [stopping, setStopping] = useState(false);
  const making = artifact?.state === "GENERATING" ? artifact : undefined;
  const name = making?.name ?? "";
  const operation = useRunOperation(making, name ? loadRecipe(name)?.operation : undefined);
  const stop = useCallback(async () => {
    if (!operation) return;
    setStopping(true);
    try {
      await cancelOperation(operation);
      await Promise.all([qc.invalidateQueries({ queryKey: workKeys.operation(id, operation) }), qc.invalidateQueries({ queryKey: artifactKeys.one(id, resourceId(name)), exact: true })]);
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
    } finally {
      setStopping(false);
    }
  }, [operation, qc, id, name]);
  return { stop: making && operation ? () => void stop() : undefined, stopping };
}
