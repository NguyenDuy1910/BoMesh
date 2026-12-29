import {
  BookOpenIcon,
  BriefcaseIcon,
  ClockIcon,
  FileTextIcon,
  GraduationCapIcon,
  type IconComponent,
  LayersIcon,
  ListIcon,
  SearchIcon,
  TableIcon,
  TargetIcon,
  TrendingUpIcon,
  ZapIcon,
} from "@/components/ui/icons";

/**
 * The icon names a profile may declare (contract §G: the preview's icon keys). A name outside it, or none, falls back
 * to the icon the caller has for the kind, so a new profile is never without a picture.
 */
const TEMPLATE_ICONS: Readonly<Record<string, IconComponent>> = {
  "file-text": FileTextIcon,
  "book-open": BookOpenIcon,
  layers: LayersIcon,
  "graduation-cap": GraduationCapIcon,
  briefcase: BriefcaseIcon,
  clock: ClockIcon,
  zap: ZapIcon,
  "trending-up": TrendingUpIcon,
  target: TargetIcon,
  search: SearchIcon,
  list: ListIcon,
  table: TableIcon,
};

export function templateIcon(name: string | undefined, fallback: IconComponent): IconComponent {
  return (name && TEMPLATE_ICONS[name]) || fallback;
}
