import { RequirePermission } from "@/components/shell/RequirePermission";
import { AiUsagePage } from "@/modules/ai-usage/components/AiUsagePage";

export default function Page() {
  return (
    <RequirePermission permission="workspaces.getAiQuota">
      <AiUsagePage />
    </RequirePermission>
  );
}
