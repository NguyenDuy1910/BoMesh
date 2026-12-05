import { WorkspaceAddressPage } from "@/modules/auth/components/WorkspaceAddressPage";

/** `/w/{code}`: a workspace's own address; never asks anyone to sign in (a member goes in, anyone else previews it). */
export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <WorkspaceAddressPage code={decodeURIComponent(code)} />;
}
