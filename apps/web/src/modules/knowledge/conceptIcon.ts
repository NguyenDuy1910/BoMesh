import {
  Banknote,
  BookOpen,
  Briefcase,
  Building2,
  Calendar,
  ChartColumn,
  Code,
  Compass,
  Cpu,
  Database,
  FileText,
  FlaskConical,
  Globe,
  GraduationCap,
  Heart,
  Landmark,
  Layers,
  Leaf,
  Lightbulb,
  Megaphone,
  Network,
  Palette,
  Scale,
  Settings,
  Shield,
  Tag,
  Target,
  Truck,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import { knowledgeCoreText } from "@/i18n/messages/knowledge-core";
import { textOf } from "@/lib/i18n";

type IconName = keyof (typeof knowledgeCoreText)["vi"]["conceptIcons"];

const ICON_LIST: readonly (readonly [IconName, LucideIcon])[] = [
  ["layers", Layers],
  ["book", BookOpen],
  ["file-text", FileText],
  ["graduation", GraduationCap],
  ["lightbulb", Lightbulb],
  ["flask", FlaskConical],
  ["cpu", Cpu],
  ["code", Code],
  ["network", Network],
  ["database", Database],
  ["shield", Shield],
  ["scale", Scale],
  ["landmark", Landmark],
  ["briefcase", Briefcase],
  ["banknote", Banknote],
  ["wallet", Wallet],
  ["chart", ChartColumn],
  ["target", Target],
  ["users", Users],
  ["heart", Heart],
  ["leaf", Leaf],
  ["globe", Globe],
  ["building", Building2],
  ["palette", Palette],
  ["megaphone", Megaphone],
  ["calendar", Calendar],
  ["settings", Settings],
  ["compass", Compass],
  ["truck", Truck],
  ["tag", Tag],
];

/**
 * The icons people give top concepts (`Concept.icon`), in picker order, with what each stands for (`label`, in the active
 * language). The names are the preview's (`CONCEPT_ICONS` in `core/catalog.js`, drawn from its sprite), so either client
 * draws what the other stored.
 */
export const CONCEPT_ICONS: readonly { name: string; label: string; icon: LucideIcon }[] = ICON_LIST.map(([name, icon]) => ({
  name,
  icon,
  get label() {
    return textOf(knowledgeCoreText).conceptIcons[name];
  },
}));

const ICONS: ReadonlyMap<string, LucideIcon> = new Map<string, LucideIcon>(ICON_LIST);

/** The icon for a stored icon name (a concept's, or a scheme's from `schemeIconName`); `fallback` (a tag by default) when
 *  there is none or it names one we don't draw. */
export const conceptIcon = (name: string | undefined, fallback: LucideIcon = Tag): LucideIcon => (name && ICONS.get(name)) || fallback;
