import type { Metadata } from "next";

import { ShareLandingPage } from "@/modules/shares/components/ShareLandingPage";

/** A link is for whoever was sent it: no search engine lists it, and no page it leads to learns its address. */
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

/** `/s/{token}`: a share, or an invite (its secret token); works signed out. */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ShareLandingPage token={decodeURIComponent(token)} />;
}
