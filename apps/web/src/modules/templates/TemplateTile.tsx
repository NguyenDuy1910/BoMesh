"use client";

import clsx from "clsx";
import { Check, type LucideIcon } from "lucide-react";
import NextLink from "next/link";
import type { ReactNode } from "react";

import type { ArtifactTemplate } from "@/modules/artifacts/api";

import { templateIcon } from "./icons";
import { templateArt } from "./sketch";
import { templateTone, toneClass, type TemplateTone } from "./tones";

/** What a template looks like: its tone, its icon and the scene drawn from its data. */
export interface TemplateLook {
  tone: TemplateTone;
  icon: LucideIcon;
  sketch: ReactNode;
}

/** A template's look (contract §G, §H): the profile's `tone` and `icon`, else the palette by `index` and the kind's icon; the art by its data and `index`. */
export function templateLook(template: ArtifactTemplate, index: number, kindIcon: LucideIcon): TemplateLook {
  return { tone: templateTone(template.tone, index), icon: templateIcon(template.icon, kindIcon), sketch: templateArt(template, index) };
}

export interface TemplateTileProps extends TemplateLook {
  title: string;
  /** One line on when to use it, under the title (clamped to two lines); none on a compact tile. */
  description?: string;
  /** Chosen (the tiles under a composer): a ring and a check on the tile. */
  selected?: boolean;
  /** Tile and label only, narrower: the Work page's "Make something new" row. */
  compact?: boolean;
  /** A link (the Work page) … */
  href?: string;
  /** … or a button (a composer's choice). */
  onPress?: () => void;
  className?: string;
}

/**
 * A template as a picture (contract §H; preview `templateTile()`): a tile in the template's tone with the scene of what
 * it makes, its icon bottom-left on a white square, and under the tile the title and (unless compact) the description.
 * The whole thing is one control: a link to New chat with the template chosen, or the button that chooses it under a
 * composer. Hover lifts it and straightens the scene's tilt (components.css).
 */
export function TemplateTile({ tone, icon: Icon, sketch, title, description, selected, compact, href, onPress, className }: TemplateTileProps) {
  const body = (
    <>
      <span className={clsx("tpl-tile", toneClass(tone), selected && "is-selected")}>
        <span className="tpl-tile__art">{sketch}</span>
        <span className="tpl-tile__badge">
          <Icon className="tpl-tile__icon" aria-hidden />
        </span>
        {selected ? <Check className="tpl-tile__check" aria-hidden /> : null}
      </span>
      <span className={clsx("tpl-tile__label", !compact && "clamp-2")} translate="no">
        {title}
      </span>
      {!compact && description ? <span className="tpl-tile__desc clamp-2">{description}</span> : null}
    </>
  );
  const cls = clsx("tpl", compact && "tpl--sm", selected && "is-selected", className);
  if (href) {
    return (
      <NextLink className={cls} href={href}>
        {body}
      </NextLink>
    );
  }
  return (
    <button type="button" className={cls} aria-pressed={selected ?? false} onClick={onPress}>
      {body}
    </button>
  );
}
