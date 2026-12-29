
import {
  BanknoteIcon,
  BookIcon,
  BriefcaseIcon,
  BuildingIcon,
  CalendarIcon,
  ChartIcon,
  CodeIcon,
  CompassIcon,
  CpuIcon,
  DatabaseIcon,
  FileTextIcon,
  FlaskIcon,
  GlobeIcon,
  GraduationIcon,
  HeartIcon,
  type IconComponent,
  LandmarkIcon,
  LayersIcon,
  LeafIcon,
  LightbulbIcon,
  MegaphoneIcon,
  NetworkIcon,
  PaletteIcon,
  ScaleIcon,
  SettingsIcon,
  ShieldIcon,
  TagIcon,
  TargetIcon,
  TruckIcon,
  UsersIcon,
  WalletIcon,
} from "@/components/ui/icons";
import { knowledgeCoreText } from "@/i18n/messages/knowledge-core";
import { textOf } from "@/lib/i18n";

type IconName = keyof (typeof knowledgeCoreText)["vi"]["conceptIcons"];

const ICON_LIST: readonly (readonly [IconName, IconComponent])[] = [
  ["layers", LayersIcon],
  ["book", BookIcon],
  ["file-text", FileTextIcon],
  ["graduation", GraduationIcon],
  ["lightbulb", LightbulbIcon],
  ["flask", FlaskIcon],
  ["cpu", CpuIcon],
  ["code", CodeIcon],
  ["network", NetworkIcon],
  ["database", DatabaseIcon],
  ["shield", ShieldIcon],
  ["scale", ScaleIcon],
  ["landmark", LandmarkIcon],
  ["briefcase", BriefcaseIcon],
  ["banknote", BanknoteIcon],
  ["wallet", WalletIcon],
  ["chart", ChartIcon],
  ["target", TargetIcon],
  ["users", UsersIcon],
  ["heart", HeartIcon],
  ["leaf", LeafIcon],
  ["globe", GlobeIcon],
  ["building", BuildingIcon],
  ["palette", PaletteIcon],
  ["megaphone", MegaphoneIcon],
  ["calendar", CalendarIcon],
  ["settings", SettingsIcon],
  ["compass", CompassIcon],
  ["truck", TruckIcon],
  ["tag", TagIcon],
];

/**
 * The icons people give top concepts (`Concept.icon`), in picker order, with what each stands for (`label`, in the active
 * language). The names are the preview's (`CONCEPT_ICONS` in `core/catalog.js`, drawn from its sprite), so either client
 * draws what the other stored.
 */
export const CONCEPT_ICONS: readonly { name: string; label: string; icon: IconComponent }[] = ICON_LIST.map(([name, icon]) => ({
  name,
  icon,
  get label() {
    return textOf(knowledgeCoreText).conceptIcons[name];
  },
}));

const ICONS: ReadonlyMap<string, IconComponent> = new Map<string, IconComponent>(ICON_LIST);

/** The icon for a stored icon name (a concept's, or a scheme's from `schemeIconName`); `fallback` (a tag by default) when
 *  there is none or it names one we don't draw. */
export const conceptIcon = (name: string | undefined, fallback: IconComponent = TagIcon): IconComponent => (name && ICONS.get(name)) || fallback;
