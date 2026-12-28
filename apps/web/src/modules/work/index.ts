/** Work module: pieces other slices import (Spaces, Library, Reader, palette). */
export { WorkGrid, WorkGridSkeleton, type WorkGridProps } from "./components/WorkGrid";
export { MaterialsPicker } from "./components/MaterialsPicker";
export {
  WORK_KINDS,
  askDocsHref,
  enabledWorkflowIds,
  isSpaceStaff,
  isWorkKind,
  kindMeta,
  workflowOf,
  workflowsFor,
  type KindMeta,
  type WorkKind,
  type Workflow,
  type WorkflowId,
} from "./kinds";
export { generationInstructions, workStatus } from "./model";
export { MATERIAL_PAGE, docStatus, isUsableDoc, useMaterialDocs, useWorkList } from "./queries";
