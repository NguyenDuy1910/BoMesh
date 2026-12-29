"use client";

import { Button, Chip, ColorSwatchPicker, Drawer, Label, Slider, type Color } from "@heroui/react";
import clsx from "clsx";
import { type CSSProperties } from "react";

import { Disclosure } from "@/components/ui/Disclosure";
import { CheckIcon, MonitorIcon, MoonIcon, PaletteIcon, RefreshIcon, SettingsIcon, SunIcon } from "@/components/ui/icons";
import { Segmented } from "@/components/ui/Segmented";
import { toast } from "@/components/ui/Toast";
import { shellText } from "@/i18n/messages/shell";
import { uiText } from "@/i18n/messages/ui";
import { textOf, useMessages } from "@/lib/i18n";
import {
  ACCENTS,
  accentHex,
  accentOf,
  BASES,
  DEFAULT_LOOK,
  FONTS,
  fontById,
  getAppearance,
  previewHue,
  RADII,
  resetLook,
  setAppearance,
  setLook,
  setMode,
  setThemePreset,
  THEMES,
  themeById,
  themeLabel,
  themePreview,
  type NamedTheme,
  type ThemeMode,
} from "@/lib/theme";

import { closeOverlay, useShellOverlays } from "./overlays";
import { useAppearance } from "./useAppearance";

const CUSTOM = "custom";

/** Mini preview of a named theme, drawn from its own colours. The default theme is featured as the recommendation. */
function ThemeCard({ theme, on, dark, featured = false }: { theme: NamedTheme; on: boolean; dark: boolean; featured?: boolean }) {
  const t = useMessages(shellText).appearanceDrawer;
  const p = themePreview(theme, dark);
  const style = {
    "--tp-bg": p.bg,
    "--tp-surface": p.surface,
    "--tp-line": p.line,
    "--tp-text": p.text,
    "--tp-muted": p.muted,
    "--tp-accent": p.accent,
    "--tp-ink": p.ink,
    "--tp-r": `${p.radius}rem`,
    fontFamily: p.font,
  } as CSSProperties;
  return (
    <button
      type="button"
      className={clsx("theme-card", featured && "theme-card--featured")}
      aria-pressed={on}
      aria-label={t.themeCard({ name: theme.label })}
      onClick={() => setThemePreset(theme.id)}
    >
      <span className="theme-card__preview" style={style} aria-hidden>
        <span className="theme-card__side">
          <i />
          <i className="is-on" />
          <i />
        </span>
        <span className="theme-card__panel">
          <b>Aa</b>
          <span className="theme-card__line" />
          <span className="theme-card__line theme-card__line--short" />
          <span className="theme-card__row">
            <span className="theme-card__btn" />
            <span className="theme-card__chip" />
          </span>
        </span>
      </span>
      {featured ? (
        <span className="theme-card__meta">
          <span className="row gap-8">
            <span className="theme-card__name">{theme.label}</span>
            <Chip size="sm" color="accent" variant="soft">
              {t.recommended}
            </Chip>
          </span>
          <span className="theme-card__note theme-card__note--wrap">{theme.pitch ?? theme.note}</span>
        </span>
      ) : (
        <span className="theme-card__meta">
          <span className="theme-card__name">{theme.label}</span>
          <span className="theme-card__note">{theme.note}</span>
        </span>
      )}
      {on && (
        <span className="theme-card__check">
          <CheckIcon className="i" aria-hidden />
        </span>
      )}
    </button>
  );
}

/** Mode; the default theme featured, the others behind “More themes”; accent, tint, radius and font behind “Customize”. A
 * disclosure starts open when what it holds is in use (preview `controls()`). */
function Controls() {
  const { mode, look, dark } = useAppearance();
  const t = useMessages(shellText).appearanceDrawer;
  const custom = look.accent === CUSTOM;
  const swatches = ACCENTS.map((a) => ({ id: a.id, label: a.label, hex: accentHex({ ...look, accent: a.id }, dark) }));
  const customHex = accentHex({ ...look, accent: CUSTOM }, dark);
  const onAccent = (color: Color) => {
    const hex = color.toString("hex").toUpperCase();
    const hit = swatches.find((s) => s.hex.toUpperCase() === hex);
    setLook({ accent: hit ? hit.id : CUSTOM });
  };
  const featured = themeById(DEFAULT_LOOK.theme);
  const others = THEMES.filter((t) => t.id !== DEFAULT_LOOK.theme);
  const current = others.find((t) => t.id === look.theme);
  const isCustom = look.theme === CUSTOM;

  return (
    <div className="stack gap-20 appearance">
      <div className="field">
        <span className="label">{t.mode}</span>
        <Segmented<ThemeMode>
          full
          label={t.mode}
          value={mode}
          onChange={setMode}
          options={[
            { value: "light", label: t.light, icon: SunIcon },
            { value: "dark", label: t.dark, icon: MoonIcon },
            { value: "system", label: t.system, icon: MonitorIcon },
          ]}
        />
      </div>
      <div className="field">
        <span className="label">{t.theme}</span>
        <div className="stack gap-8">
          {featured ? <ThemeCard theme={featured} on={look.theme === featured.id} dark={dark} featured /> : null}
          <Disclosure icon={PaletteIcon} title={t.moreThemes} summary={current ? current.label : t.themeCount(others.length)} defaultOpen={Boolean(current)}>
            <div className="theme-gallery">
              {others.map((t) => (
                <ThemeCard key={t.id} theme={t} on={look.theme === t.id} dark={dark} />
              ))}
            </div>
          </Disclosure>
        </div>
      </div>
      <Disclosure
        icon={SettingsIcon}
        title={t.customize}
        summary={isCustom ? t.custom : `${accentOf(look).label} · ${RADII.find((r) => r.id === look.radius)?.label ?? ""} · ${fontById(look.font).label}`}
        defaultOpen={isCustom}
      >
        <div className="stack gap-20">
          <div className="field">
            <span className="label">{t.accent}</span>
            {/* Swatch ids are their colours, which follow the mode and hue; React Aria can't change an item's id, so remount. */}
            <ColorSwatchPicker
              key={[...swatches.map((s) => s.hex), customHex].join()}
              aria-label={t.accent}
              value={custom ? customHex : (swatches.find((s) => s.id === look.accent)?.hex ?? swatches[0].hex)}
              onChange={onAccent}
            >
              {swatches.map((s) => (
                <ColorSwatchPicker.Item key={s.id} color={s.hex} aria-label={s.label}>
                  <ColorSwatchPicker.Swatch colorName={s.label} />
                  <ColorSwatchPicker.Indicator />
                </ColorSwatchPicker.Item>
              ))}
              <ColorSwatchPicker.Item color={customHex} aria-label={t.customHue}>
                <span className="color-swatch-picker__swatch hue-swatch" aria-hidden />
                <ColorSwatchPicker.Indicator />
              </ColorSwatchPicker.Item>
            </ColorSwatchPicker>
            {custom && (
              <Slider
                className="hue-field mt-12"
                minValue={0}
                maxValue={360}
                step={1}
                value={Math.round(look.hue)}
                onChange={(v) => previewHue(Number(v))}
                onChangeEnd={(v) => setLook({ accent: CUSTOM, hue: Number(v) })}
              >
                <div className="row">
                  <Label className="t-xs muted grow">{t.hue}</Label>
                  <Slider.Output className="mono t-xs muted">{({ state }) => `${Math.round(state.values[0])}°`}</Slider.Output>
                </div>
                <Slider.Track className="hue-track">
                  <Slider.Thumb />
                </Slider.Track>
              </Slider>
            )}
            <div className="description">{t.accentHint}</div>
          </div>
          <div className="field">
            <span className="label">{t.tint}</span>
            <Segmented
              full
              label={t.tint}
              value={look.base}
              onChange={(base) => setLook({ base })}
              options={BASES.map((b) => ({ value: b.id, label: b.label }))}
            />
            <div className="description">{t.tintHint}</div>
          </div>
          <div className="field">
            <span className="label">{t.radius}</span>
            <Segmented
              full
              label={t.radius}
              value={look.radius}
              onChange={(radius) => setLook({ radius })}
              options={RADII.map((r) => ({ value: r.id, label: r.id === "xl" ? "XL" : r.label }))}
            />
          </div>
          <div className="field">
            <span className="label">{t.font}</span>
            <div className="font-options" role="group" aria-label={t.font}>
              {FONTS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className="font-option"
                  aria-pressed={look.font === f.id}
                  style={{ fontFamily: f.stack }}
                  onClick={() => setLook({ font: f.id })}
                >
                  <span className="font-option__sample">Aa</span>
                  <span className="font-option__name">{f.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </Disclosure>
    </div>
  );
}

/**
 * Appearance (preview `DR.appearance`): one personal theme for the whole
 * interface. Clear backdrop, so the app behind re-themes live.
 */
export function AppearanceDrawer() {
  const { open } = useShellOverlays();
  const isOpen = open === "appearance";
  const { look } = useAppearance();
  const t = useMessages(shellText);
  const ui = useMessages(uiText);
  const isDefaultLook = (["theme", "accent", "base", "radius", "font"] as const).every((k) => look[k] === DEFAULT_LOOK[k]);

  const reset = () => {
    const before = getAppearance();
    resetLook();
    toast(textOf(shellText).appearanceDrawer.wasReset({ name: themeLabel(DEFAULT_LOOK) }), { undo: () => setAppearance(before) });
  };

  return (
    <Drawer.Backdrop variant="transparent" isOpen={isOpen} onOpenChange={(o) => !o && closeOverlay()}>
      <Drawer.Content placement="right">
        <Drawer.Dialog>
          <Drawer.CloseTrigger aria-label={ui.close} />
          <Drawer.Header>
            <Drawer.Heading>{t.appearance}</Drawer.Heading>
            <p className="drawer__description">{t.appearanceDrawer.description}</p>
          </Drawer.Header>
          <Drawer.Body>{isOpen && <Controls />}</Drawer.Body>
          <Drawer.Footer>
            <div className="drawer__footer-start row gap-8">
              {isDefaultLook ? null : (
                <Button variant="ghost" onPress={reset}>
                  <RefreshIcon className="i" aria-hidden />
                  {t.appearanceDrawer.resetTo({ name: themeLabel(DEFAULT_LOOK) })}
                </Button>
              )}
            </div>
            <Button slot="close" variant="primary">
              {ui.done}
            </Button>
          </Drawer.Footer>
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
}
