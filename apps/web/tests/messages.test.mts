import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Resolves the catalogs' aliased imports; the modules below must load after it.
import "./support/register-aliases.mjs";

const { core } = await import("../src/i18n/messages/index.ts");
const { renderLang } = await import("../src/lib/i18n.ts");

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const MESSAGES = join(SRC, "i18n/messages");

type Catalog = { vi: unknown; en: unknown };
const isCatalog = (v: unknown): v is Catalog => typeof v === "object" && v !== null && "vi" in v && "en" in v;

/** Every catalog: the shell-wide one and each area's `defineMessages(vi, en)` export. */
const catalogs: [name: string, catalog: Catalog][] = [["core", core]];
for (const file of readdirSync(MESSAGES).filter((f) => f.endsWith(".ts") && !["index.ts", "vi.ts", "en.ts"].includes(f))) {
  const mod = (await import(join(MESSAGES, file))) as Record<string, unknown>;
  for (const [name, value] of Object.entries(mod)) if (isCatalog(value)) catalogs.push([`${file}:${name}`, value]);
}

/**
 * A sample value that works as a count and as a name (a String object "3": formats, compares and slices), and lists
 * for list parameters.
 */
const ANY = () => new String("3");
const LIST = () => [ANY(), ANY()];
const SAMPLE = new Proxy({} as Record<string, unknown>, {
  get: (_, key) => (typeof key === "symbol" ? undefined : /^ns$|names|nouns|list|items|topics/i.test(key) ? LIST() : ANY()),
});

const broken = (text: string) => /undefined|NaN|\[object /.test(text);

/** A message function rendered with sample values: one object of named values, or positional values or lists. */
function render(fn: (...args: unknown[]) => unknown): string {
  const arity = Math.max(1, fn.length);
  const attempts: unknown[][] = [[SAMPLE], Array.from({ length: arity }, ANY), Array.from({ length: arity }, LIST)];
  let last = "";
  for (const args of attempts) {
    try {
      last = String(fn(...args));
      if (!broken(last)) return last;
    } catch (error) {
      last = `[threw ${String(error)}]`;
    }
  }
  return last;
}

/** Every string of a catalog with its key path; functions are rendered with sample values. */
function strings(node: unknown, path = ""): [path: string, text: string][] {
  if (typeof node === "string") return [[path, node]];
  if (typeof node === "function") return [[`${path}()`, render(node as (...args: unknown[]) => unknown)]];
  if (typeof node !== "object" || node === null) return [];
  return Object.entries(node).flatMap(([k, v]) => strings(v, path ? `${path}.${k}` : k));
}

/** Every message of every catalog in one language, rendered with that language active (formatters, `plural()`). */
function all(lang: "vi" | "en"): (readonly [path: string, text: string])[] {
  renderLang(lang);
  try {
    return catalogs.flatMap(([name, c]) => strings(c[lang]).map(([path, text]) => [`${name} ${path}`, text] as const));
  } finally {
    renderLang("vi");
  }
}

/**
 * Vietnamese terms retired by product-language-guidelines §2.7 (and localization §9: no “thất bại”, “không thành công”,
 * “Vui lòng” in routine copy, “bởi” passives). Matched case-insensitively anywhere in a value.
 */
const RETIRED = [
  "bộ sưu tập",
  "duyệt tìm",
  "kiểm duyệt",
  "xuất bản",
  "knowledge studio",
  "hộp thư",
  "biên tập viên",
  "mọi người",
  "đóng góp",
  "bài gửi",
  "cuộc trò chuyện mới",
  "công việc của bạn",
  "trò chuyện ai",
  "đã thay đổi tại nguồn",
  "thất bại",
  "không thành công",
  "có thể tìm kiếm",
  "đến hạn rà soát",
  "đến hạn xác minh lại",
  "độ tin cậy",
  "đang phân tích",
  "đã phân tích",
  "đã yêu cầu chỉnh sửa",
  "hủy liên kết",
  "bỏ liên kết",
  "vui lòng",
  "xin lỗi",
  " bởi ",
  "prompt phân loại",
];

/** Whole labels retired as names: the old Activity, Manage and connector names. */
const RETIRED_LABELS = ["Hoạt động", "Quản lý", "Nguồn"];

/** The one sanctioned use of a retired term (product language §2.7): the processing state ANALYZED. */
const EXCEPTIONS: Readonly<Record<string, string>> = { "core state.processing.analyzed.label": "đã phân tích" };

const fold = (s: string) => s.normalize("NFC").toLocaleLowerCase("vi");
/** Vietnamese letters: a Latin letter with a diacritic (after decomposition), or đ. */
const hasVietnamese = (s: string) => /[đĐ]|[A-Za-z][\u0300-\u036f]/.test(s.normalize("NFD"));

test("the shell-wide Vietnamese catalog uses no retired term (product language §2.7)", () => {
  const vi = strings(core.vi).map(([path, text]) => [`core ${path}`, text] as const);
  const found = vi.flatMap(([path, text]) =>
    RETIRED.filter((term) => EXCEPTIONS[path] !== term && fold(text).includes(fold(term))).map((term) => `${path}: “${term}” in “${text}”`),
  );
  assert.deepEqual(found, []);
  assert.deepEqual(
    vi.filter(([, text]) => RETIRED_LABELS.includes(text.trim())),
    [],
  );
  // Space is “cộng đồng”; “không gian” alone is only ever part of “không gian làm việc”.
  assert.deepEqual(
    vi.filter(([, text]) => /không gian(?! làm việc)/.test(fold(text))),
    [],
  );
});

test("Vietnamese labels and places carry no “của bạn” (localization §9.12)", () => {
  const labels = strings(core.vi).filter(([path]) => path.startsWith("nav.") || /\.label(\(\))?$/.test(path));
  assert.deepEqual(
    labels.filter(([, text]) => fold(text).includes("của bạn")),
    [],
  );
});

test("the glossary's terms are the catalog's, in both languages (product language §2.1, §2.4)", () => {
  const pairs: [string, string, string][] = [
    [core.vi.nav.studio, core.en.nav.studio, "Quản trị tài liệu|Knowledge Studio"],
    [core.vi.nav.collections, core.en.nav.collections, "Kho tài liệu|Collections"],
    [core.vi.nav.sources, core.en.nav.sources, "Nguồn dữ liệu|Sources"],
    [core.vi.nav.browse, core.en.nav.browse, "Tra cứu|Browse"],
    [core.vi.nav.inbox, core.en.nav.inbox, "Thông báo|Inbox"],
    [core.vi.nav.spaces, core.en.nav.spaces, "Cộng đồng|Spaces"],
    [core.vi.state.publication.published.label, core.en.state.publication.published.label, "Đã công bố|Published"],
    [core.vi.state.processing.failed.label, core.en.state.processing.failed.label, "Không xử lý được|Processing failed"],
    [core.vi.state.processing.outdated.label, core.en.state.processing.outdated.label, "Nguồn đã thay đổi|Changed at source"],
    [core.vi.state.processing.analyzed.label, core.en.state.processing.analyzed.label, "Đã phân tích — chưa index|Analyzed, not indexed"],
    [core.vi.state.processing.held.label, core.en.state.processing.held.label, "Chờ xác nhận|Awaiting confirmation"],
    [core.vi.state.verification.review.label, core.en.state.verification.review.label, "Cần xác minh lại|Re-verification due"],
    [core.vi.state.lifecycle.stored.label, core.en.state.lifecycle.stored.label, "Đã tải lên, chưa tra cứu được|Uploaded, not searchable"],
  ];
  assert.deepEqual(
    pairs.map(([vi, en]) => `${vi}|${en}`),
    pairs.map(([, , want]) => want),
  );
});

test("every message in both languages is non-empty text and renders its values", () => {
  for (const lang of ["vi", "en"] as const) {
    const texts = all(lang);
    assert.deepEqual(
      texts.filter(([, text]) => !text.trim()),
      [],
      `${lang}: empty message`,
    );
    const calls = texts.filter(([path]) => path.endsWith("()"));
    assert.deepEqual(
      calls.filter(([, text]) => broken(text) || text.startsWith("[threw")),
      [],
      `${lang}: a parameter didn’t render`,
    );
  }
});

test("English copy is English, with curly quotes and the single ellipsis (localization §9b)", () => {
  const en = all("en");
  // Placeholders may show an example of the workspace's content ("e.g. 123/QĐ-ĐT"): that is content, not copy.
  assert.deepEqual(
    en.filter(([path, text]) => !/Placeholder$/.test(path) && hasVietnamese(text.split("Tiếng Việt").join(""))),
    [],
  );
  assert.deepEqual(
    en.filter(([, text]) => /[A-Za-z]'[A-Za-z]|"|\.\.\./.test(text)),
    [],
  );
});

/** Source files of the interface (everything under src/ except the catalogs and the server-text dictionary). */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return path === join(SRC, "i18n") ? [] : sources(path);
    return /\.(ts|tsx)$/.test(entry) && !entry.endsWith(".d.ts") ? [path] : [];
  });
}

/**
 * Lines of a source file outside an exemption: `// i18n-exempt: <reason>` covers the statement after it (up to its `;`
 * or a blank line), for Vietnamese that matches content (commentary filters, stop words, diacritic folding).
 */
function unexempted(lines: string[]): [index: number, line: string][] {
  const out: [number, string][] = [];
  let exempt = false;
  lines.forEach((line, i) => {
    const comment = /^\s*(\/\/|\/?\*)/.test(line);
    if (/i18n-exempt/.test(line)) exempt = true;
    else if (!exempt && !comment) out.push([i, line]);
    if (exempt && !comment && (/;\s*$/.test(line) || !line.trim())) exempt = false;
  });
  return out;
}

test("interface text lives only in the catalogs (localization §3.2)", () => {
  const stray = sources(SRC).flatMap((file) => {
    const text = readFileSync(file, "utf8");
    if (/i18n-exempt-file:/.test(text)) return [];
    return unexempted(text.split("\n"))
      .filter(([, line]) => hasVietnamese(line))
      .map(([i, line]) => `${file.slice(SRC.length)}:${i + 1}: ${line.trim().slice(0, 100)}`);
  });
  assert.deepEqual(stray, []);
});
