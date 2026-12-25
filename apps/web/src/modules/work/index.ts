/** Work module: pieces other slices import (Spaces, Library, Reader, palette, New chat's Practice). */
export { WorkItemRow, type WorkItemRowProps } from "./components/WorkItemRow";
export { NewWorkMenu } from "./components/WorkFlows";
export { MaterialsPicker } from "./components/MaterialsPicker";
export { useStartWork } from "./actions";
export {
  WORK_KINDS,
  enabledWorkflowIds,
  isSpaceStaff,
  isWorkKind,
  kindMeta,
  newWorkHref,
  spaceFits,
  workflowOf,
  workflowsFor,
  type KindMeta,
  type WorkKind,
  type Workflow,
  type WorkflowId,
} from "./kinds";
export { defaultTitle, generationInstructions, workStatus, workSummary } from "./model";
export { MATERIAL_PAGE, docStatus, isUsableDoc, useMaterialDocs, useWorkList } from "./queries";
export type { QuizFormat } from "./quiz";
