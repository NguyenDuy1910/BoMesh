import { BookOpen, Briefcase, Clock, FileText, GraduationCap, Layers, List, Search, Table2, Target, TrendingUp, Zap, type LucideIcon } from "lucide-react";

/**
 * The icon names a profile may declare (contract §G: the client's set, lucide). A name outside it, or none, falls back
 * to the icon the caller has for the kind, so a new profile is never without a picture.
 */
const TEMPLATE_ICONS: Readonly<Record<string, LucideIcon>> = {
  "file-text": FileText,
  "book-open": BookOpen,
  layers: Layers,
  "graduation-cap": GraduationCap,
  briefcase: Briefcase,
  clock: Clock,
  zap: Zap,
  "trending-up": TrendingUp,
  target: Target,
  search: Search,
  list: List,
  table: Table2,
};

export function templateIcon(name: string | undefined, fallback: LucideIcon): LucideIcon {
  return (name && TEMPLATE_ICONS[name]) || fallback;
}
