"use client";

import { Button, Dropdown, Header, Label } from "@heroui/react";

import { GlobeIcon } from "@/components/ui/icons";
import { SubmenuPopover } from "@/components/ui/SubmenuPopover";
import { Segmented } from "@/components/ui/Segmented";
import { LANG_NAMES, LANGS } from "@/i18n/messages";
import { setLanguage, useLang, useMessages } from "@/lib/i18n";

/**
 * The interface language picker (localization-standards §12): Preferences, the account menu, the sign-in pages and
 * the command palette. Each language is named in itself, so a reader finds theirs whatever the interface shows.
 * Choosing one switches at once; the whole interface changing is its own feedback.
 */

const OPTIONS = LANGS.map((value) => ({ value, label: LANG_NAMES[value] }));

/** One checked row per language, for a single-selection menu section. */
const languageItems = () =>
  LANGS.map((value) => (
    <Dropdown.Item key={value} id={value} textValue={LANG_NAMES[value]} onAction={() => setLanguage(value)}>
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
        <Segmented value={lang} options={OPTIONS} onChange={(next) => setLanguage(next)} label={m.language.label} />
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
        <GlobeIcon className="i" aria-hidden />
        <Label className="grow">{m.language.label}</Label>
        <span className="menu-item__meta" translate="no">
          {LANG_NAMES[lang]}
        </span>
        <Dropdown.SubmenuIndicator />
      </Dropdown.Item>
      <SubmenuPopover>
        <Dropdown.Menu aria-label={m.language.label}>
          <Dropdown.Section selectionMode="single" selectedKeys={[lang]}>
            <Header>{m.language.label}</Header>
            {languageItems()}
          </Dropdown.Section>
        </Dropdown.Menu>
      </SubmenuPopover>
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
        <GlobeIcon className="i i-sm" aria-hidden />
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
