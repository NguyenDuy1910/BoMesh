"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import type { IconComponent } from "@/components/ui/icons";
import type { ArtifactTemplate } from "@/modules/artifacts/api";

import { templateIcon } from "./icons";
import { templateArt } from "./sketch";
import { templateTone, toneClass, type TemplateTone } from "./tones";

/** What a template looks like: its tone, its icon and the scene drawn from its data. */
export interface TemplateLook {
  tone: TemplateTone;
  icon: IconComponent;
  sketch: ReactNode;
}

/** A template's look (contract §G, §H): the profile's `tone` and `icon`, else the palette by `index` and the kind's icon; the art by its data and `index`. */
export function templateLook(template: ArtifactTemplate, index: number, kindIcon: IconComponent): TemplateLook {
  return { tone: templateTone(template.tone, index), icon: templateIcon(template.icon, kindIcon), sketch: templateArt(template, index) };
}

export interface TemplateTileProps extends TemplateLook {
  title: string;
  /** One line on when to use it, under the title (clamped to three lines). */
  description?: string;
  /** A quick start under a composer: it fills the box. */
  onPress: () => void;
  className?: string;
}

/**
 * A template as a picture (contract §H; preview `templateTile()`): a tile in the template's tone with the scene of what
 * it makes, its icon bottom-left on a white square, and under the tile the title and the description. The whole thing
 * is one button that fills the composer with the template's request. Hover lifts it and straightens the scene's tilt
 * (components.css).
 */
export function TemplateTile({ tone, icon: Icon, sketch, title, description, onPress, className }: TemplateTileProps) {
  return (
    <button type="button" className={clsx("tpl", className)} onClick={onPress}>
      <span className={clsx("tpl-tile", toneClass(tone))}>
        <span className="tpl-tile__art">{sketch}</span>
        <span className="tpl-tile__badge">
          <Icon className="tpl-tile__icon" aria-hidden />
        </span>
      </span>
      <span className="tpl-tile__label clamp-2" translate="no">
        {title}
      </span>
      {description ? <span className="tpl-tile__desc clamp-3">{description}</span> : null}
    </button>
  );
}
