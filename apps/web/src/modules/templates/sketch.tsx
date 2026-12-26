import { useId, type CSSProperties, type ReactNode } from "react";

import type { ArtifactTemplate } from "@/modules/artifacts/api";

/**
 * The picture inside a template tile (contract §H): an SVG scene composed from the template's own fields, so two
 * templates never look the same and a new profile gets its art for free. No raster, no per-key artwork: a DRAFT is a
 * fan of pages (as many as its chapters call for) with a cover block, a seal when it has a declaration or summary, a
 * tag band when its cover names a course, a chart on a body page when it lists figures or tables; a QUIZ is one answer
 * sheet with its question rows, a clock when it is timed, stars when hard, a leaf-tick when easy. Behind the scene a
 * soft gradient and two faint shapes, placed by `index` so neighbours differ; the whole scene is tilted by `index`
 * (CSS `--tilt`, straightened on hover by components.css). Everything is drawn in the tone's ink (`currentColor`) and
 * the surface colour, so the one scene works in both themes.
 */

type Outline = NonNullable<ArtifactTemplate["outline"]>;
type Art = Pick<ArtifactTemplate, "kind" | "outline" | "options">;

/** Four angles, so a strip never shows the same tilt twice in a row. */
const TILTS = [-5, 3, -2, 4] as const;
/** Where the faint shapes sit, one placement per tilt. */
const BIG = [
  { cx: 132, cy: 18 },
  { cx: 26, cy: 104 },
  { cx: 138, cy: 100 },
  { cx: 22, cy: 16 },
] as const;
const SMALL = [
  { cx: 24, cy: 98 },
  { cx: 136, cy: 22 },
  { cx: 22, cy: 28 },
  { cx: 140, cy: 96 },
] as const;

const QUESTION_MAX = 6;
const QUESTION_MIN = 3;
const PAGE = { w: 58, h: 74 } as const;
const SHEET = { w: 66, h: 80 } as const;

const INK = { fill: "currentColor", fillOpacity: 0.42 } as const;
const FAINT = { fill: "currentColor", fillOpacity: 0.22 } as const;
const SURFACE: CSSProperties = { fill: "var(--surface)" };

/** The scene a template's data calls for, tilted by its place in the row. */
export function templateArt(template: Art, index: number): ReactNode {
  return <TemplateArt template={template} index={index} />;
}

function TemplateArt({ template, index }: { template: Art; index: number }) {
  const i = ((index % TILTS.length) + TILTS.length) % TILTS.length;
  /* The gradient and shadow are defs: their ids must be this tile's own, however many tiles a page shows. */
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const grad = `tpl-g-${uid}`;
  const shadow = `tpl-s-${uid}`;
  return (
    <svg className="tpl-art" viewBox="0 0 160 120" preserveAspectRatio="xMidYMid slice" aria-hidden focusable="false">
      <defs>
        <radialGradient id={grad} cx="18%" cy="0%" r="115%">
          <stop offset="0" style={{ stopColor: "var(--surface)", stopOpacity: 0.72 }} />
          <stop offset="1" style={{ stopColor: "var(--surface)", stopOpacity: 0 }} />
        </radialGradient>
        <filter id={shadow} x="-20%" y="-20%" width="140%" height="150%">
          <feDropShadow dx="0" dy="2.5" stdDeviation="2.2" floodColor="currentColor" floodOpacity="0.2" />
        </filter>
      </defs>
      <rect width="160" height="120" fill={`url(#${grad})`} />
      <circle {...BIG[i]} r="46" fill="currentColor" fillOpacity="0.07" />
      <circle {...SMALL[i]} r="11" fill="currentColor" fillOpacity="0.11" />
      <g className="tpl-art__scene" style={{ "--tilt": `${TILTS[i]}deg` } as CSSProperties}>
        {template.kind === "QUIZ" ? <Sheet options={template.options} shadow={shadow} /> : <Pages outline={template.outline} shadow={shadow} />}
      </g>
    </svg>
  );
}

/* ───── DRAFT: a fan of pages ───── */

/** How many pages the chapters call for: one (with a second peeking behind), two, or three fanned. */
function pageAngles(min: number | undefined): readonly number[] {
  const n = min ?? 3;
  if (n <= 2) return [0];
  if (n === 3) return [-6, 0];
  return [-6, 6, 0];
}

function Pages({ outline, shadow }: { outline: Outline | undefined; shadow: string }) {
  const angles = pageAngles(outline?.chapters?.min);
  const front = outline?.front ?? [];
  const cover = outline?.cover ?? [];
  const seal = front.includes("declaration") || front.includes("summary");
  const band = cover.includes("course");
  const chart = front.includes("figures") || front.includes("tables");
  const x = 80 - PAGE.w / 2;
  const y = 60 - PAGE.h / 2 + 4;
  const cx = x + PAGE.w / 2;
  const cy = y + PAGE.h / 2;
  const peek = angles.length === 1;
  const body = (key: string, top: number, lines: number, wide = 36) =>
    Array.from({ length: lines }, (_, k) => <rect key={`${key}-${k}`} x={x + 9} y={top + k * 6} width={wide - ((k * 7) % 11)} height={2} rx={1} {...FAINT} />);
  return (
    <>
      {peek ? <rect x={x + 7} y={y - 5} width={PAGE.w} height={PAGE.h} rx={3.5} transform={`rotate(5 ${cx + 7} ${cy - 5})`} style={SURFACE} stroke="currentColor" strokeOpacity="0.3" strokeWidth="1" filter={`url(#${shadow})`} /> : null}
      {angles.map((a, k) => {
        const last = k === angles.length - 1;
        return (
          <g key={a} transform={`rotate(${a} ${cx} ${cy})`}>
            <rect x={x} y={y} width={PAGE.w} height={PAGE.h} rx={3.5} style={SURFACE} stroke="currentColor" strokeOpacity="0.3" strokeWidth="1" filter={`url(#${shadow})`} />
            {last ? (
              <>
                {band ? <rect x={x} y={y + 7} width={PAGE.w} height={6} fill="currentColor" fillOpacity="0.14" /> : null}
                {/* The cover: the school line, the title (wide, two bars), the authors' line. */}
                <rect x={cx - 15} y={y + 18} width={30} height={2} rx={1} {...FAINT} />
                <rect x={cx - 19} y={y + 25} width={38} height={3.5} rx={1.5} {...INK} />
                <rect x={cx - 13} y={y + 31} width={26} height={3.5} rx={1.5} {...INK} />
                <rect x={cx - 10} y={y + 39} width={20} height={2} rx={1} {...FAINT} />
                {body("c", y + 50, 3, 40)}
                {seal ? (
                  <>
                    <circle cx={x + PAGE.w - 11} cy={y + 12} r={5} fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1" />
                    <circle cx={x + PAGE.w - 11} cy={y + 12} r={2} fill="currentColor" fillOpacity="0.55" />
                    <path d={`M${x + PAGE.w - 14} ${y + 16} l-1.5 6 l3.5 -2 l3.5 2 l-1.5 -6`} fill="currentColor" fillOpacity="0.4" />
                  </>
                ) : null}
              </>
            ) : (
              <>
                <rect x={x + 9} y={y + 10} width={22} height={3} rx={1.5} {...INK} />
                {body(`b${k}`, y + 19, chart && k === 0 ? 3 : 7)}
                {chart && k === 0 ? (
                  <>
                    <rect x={x + 9} y={y + 56} width={5} height={9} rx={1} {...INK} />
                    <rect x={x + 17} y={y + 50} width={5} height={15} rx={1} {...INK} />
                    <rect x={x + 25} y={y + 44} width={5} height={21} rx={1} {...INK} />
                    <rect x={x + 33} y={y + 53} width={5} height={12} rx={1} {...INK} />
                    <rect x={x + 9} y={y + 66} width={30} height={1} {...FAINT} />
                  </>
                ) : null}
              </>
            )}
          </g>
        );
      })}
    </>
  );
}

/* ───── QUIZ: one answer sheet ───── */

const STAR = "M0 -4 L1.1 -1.1 L4 0 L1.1 1.1 L0 4 L-1.1 1.1 L-4 0 L-1.1 -1.1 Z";

function Sheet({ options, shadow }: { options: ArtifactTemplate["options"]; shadow: string }) {
  const asked = Number(options?.questions);
  const rows = Number.isFinite(asked) && asked > 0 ? Math.min(QUESTION_MAX, Math.max(QUESTION_MIN, Math.round(asked))) : 5;
  const timed = !!options?.minutes;
  const difficulty = options?.difficulty;
  const x = 80 - SHEET.w / 2;
  const y = 60 - SHEET.h / 2 + 3;
  const step = (SHEET.h - 22) / QUESTION_MAX;
  return (
    <>
      <rect x={x} y={y} width={SHEET.w} height={SHEET.h} rx={3.5} style={SURFACE} stroke="currentColor" strokeOpacity="0.3" strokeWidth="1" filter={`url(#${shadow})`} />
      <rect x={x + 8} y={y + 8} width={26} height={3} rx={1.5} {...INK} />
      {Array.from({ length: rows }, (_, r) => {
        const ry = y + 20 + r * step;
        const filled = r === 0 ? 1 : r === 2 ? 2 : -1;
        return (
          <g key={r}>
            <rect x={x + 8} y={ry - 1} width={14 + ((r * 5) % 8)} height={2} rx={1} {...FAINT} />
            {Array.from({ length: 4 }, (_, j) => {
              const cxj = x + 34 + j * 8;
              return j === filled ? (
                <circle key={j} cx={cxj} cy={ry} r={2.4} fill="currentColor" fillOpacity="0.7" />
              ) : (
                <circle key={j} cx={cxj} cy={ry} r={2.2} fill="none" stroke="currentColor" strokeOpacity="0.45" strokeWidth="0.9" />
              );
            })}
          </g>
        );
      })}
      {timed ? (
        <g transform="translate(132 94)">
          <circle r={10} style={SURFACE} stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.2" filter={`url(#${shadow})`} />
          <circle r={1.2} fill="currentColor" fillOpacity="0.7" />
          <path d="M0 0 L0 -6.5 M0 0 L4.5 2" stroke="currentColor" strokeOpacity="0.7" strokeWidth="1.3" strokeLinecap="round" fill="none" />
        </g>
      ) : null}
      {difficulty === "hard" ? (
        <g fill="currentColor" fillOpacity="0.55">
          <path d={STAR} transform="translate(26 30) scale(1.3)" />
          <path d={STAR} transform="translate(37 18) scale(0.9)" />
          <path d={STAR} transform="translate(17 16) scale(0.7)" />
        </g>
      ) : difficulty === "easy" ? (
        <path d="M16 26 C 20 34, 28 36, 36 28 C 30 32, 24 30, 20 24 Z M20 28 L24 32 L34 22" fill="currentColor" fillOpacity="0.3" stroke="currentColor" strokeOpacity="0.6" strokeWidth="1.2" strokeLinejoin="round" strokeLinecap="round" />
      ) : null}
    </>
  );
}
