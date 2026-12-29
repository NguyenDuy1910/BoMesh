"use client";

import { Page } from "@/components/ui/Page";
import { useSection } from "@/lib/navigation";

import { KnowledgeHeader, useLibrarySections, type LibrarySection } from "../../components/KnowledgeHeader";
import { FilesSection } from "./FilesSection";
import { SavedSection } from "./SavedSection";

/**
 * Knowledge's personal sections (`/knowledge/library?tab=saved|files`, preview `P.library`): Saved and My files,
 * each a sidebar sub-row titled by its name. No tab bar. My files is its own page: Upload in the top row, and the
 * whole page takes dropped files.
 */
export function LibraryPage() {
  const tab = useSection(useLibrarySections(), "saved") as LibrarySection;
  if (tab === "files") return <FilesSection />;
  return (
    <Page width="wide" className="lib">
      <KnowledgeHeader section={tab} actions={null} />
      <SavedSection />
    </Page>
  );
}
