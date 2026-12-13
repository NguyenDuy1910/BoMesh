"use client";

import { Button, Dropdown, Header, Label } from "@heroui/react";
import { Globe } from "lucide-react";

import { Segmented } from "@/components/ui/Segmented";
import { toast } from "@/components/ui/Toast";
import { LANG_NAMES, LANGS, type Lang } from "@/i18n/messages";
import { activeLang, setLanguage, textOf, useLang, useMessages } from "@/lib/i18n";

/**
 * The interface language picker (localization-standards §12): Preferences, the account menu, the sign-in pages and
 * the command palette. Each language is named in itself, so a reader finds theirs whatever the interface shows.
 */

/** Switch at once, with Undo (the one toast whose action reverts a preference). */
export function chooseLanguage(next: Lang): void {
  const before = activeLang();
  if (next === before) return;
  setLanguage(next);
  const t = textOf().language;
  toast(t.changed({ name: LANG_NAMES[next] }), { action: { label: t.undo, onPress: () => setLanguage(before) } });
}

const OPTIONS = LANGS.map((value) => ({ value, label: LANG_NAMES[value] }));

/** One checked row per language, for a single-selection menu section. */
const languageItems = () =>
  LANGS.map((value) => (
    <Dropdown.Item key={value} id={value} textValue={LANG_NAMES[value]} onAction={() => chooseLanguage(value)}>
      <Label className="grow" translate="no" lang={value}>
        {LANG_NAMES[value]}
      </Label>
      <Dropdown.ItemIndicator />
    </Dropdown.Item>
  ));

/** Preferences: a field with one segment per language. */
export function LanguageField() {
  const m = useMessages();
  const lang = useLang();
  return (
    <div className="field">
      <span className="label">{m.language.label}</span>
      <div translate="no">
        <Segmented value={lang} options={OPTIONS} onChange={chooseLanguage} label={m.language.label} />
      </div>
    </div>
  );
}

/** Account menu: a submenu row showing the current language. */
export function LanguageSubmenu() {
  const m = useMessages();
  const lang = useLang();
  return (
    <Dropdown.SubmenuTrigger>
      <Dropdown.Item id="language" textValue={m.language.label}>
        <Globe className="i" aria-hidden />
        <Label className="grow">{m.language.label}</Label>
        <span className="menu-item__meta" translate="no">
          {LANG_NAMES[lang]}
        </span>
        <Dropdown.SubmenuIndicator />
      </Dropdown.Item>
      <Dropdown.Popover>
        <Dropdown.Menu aria-label={m.language.label}>
          <Dropdown.Section selectionMode="single" selectedKeys={[lang]}>
            <Header>{m.language.label}</Header>
            {languageItems()}
          </Dropdown.Section>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown.SubmenuTrigger>
  );
}

/** Sign-in pages: a compact menu button opposite the logo. */
export function LanguageMenuButton() {
  const m = useMessages();
  const lang = useLang();
  return (
    <Dropdown>
      <Button size="sm" variant="tertiary" aria-label={`${m.language.label}: ${LANG_NAMES[lang]}`}>
        <Globe className="i i-sm" aria-hidden />
        <span translate="no">{LANG_NAMES[lang]}</span>
      </Button>
      <Dropdown.Popover placement="bottom end" offset={4}>
        <Dropdown.Menu aria-label={m.language.label}>
          <Dropdown.Section selectionMode="single" selectedKeys={[lang]}>
            {languageItems()}
          </Dropdown.Section>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}
