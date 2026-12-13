# Localization standards

The single source of truth for **how BoMesh is localized**: the i18n architecture, how to write strings, Vietnamese style, locale formatting, fallback and translation quality. Which words to use (the Vietnamese-first terminology) lives in [product-language-guidelines.md](product-language-guidelines.md); this file explains how those words get on screen correctly. Supersedes the "Language" section of DESIGN_SYSTEM.md, which now points here.

> **Current decision (2026-12-13): two interface languages.** Vietnamese is the default and is written first;
> English is written to the same product standard with the English column of the glossary and the English style
> (§9b) — never machine-translated, never derived from the Vietnamese sentence shape. The interface language is a
> personal preference (§12). Every web interface string lives in a typed catalog with both languages
> (`apps/web/src/i18n/messages`, §3); the server renders the language of the `bomesh.lang` cookie, so the first paint
> is right and nothing rewrites the page. In Vietnamese, text the server sends in English (error messages, field
> violations) is still looked up by `serverText()` in `src/i18n/vi.ts`; in English it shows as sent. The preview is
> written in English and localizes to Vietnamese with its translator (`scripts/core/i18n.js`, §2).

## 1. Principles

1. **Vietnamese first.** BoMesh is built for Vietnamese organizations. Vietnamese is the **default and primary** interface language: copy is *written* in Vietnamese by people who use the product, not translated from English. English is the second language and follows the Vietnamese meaning. A screen is not done until the Vietnamese reads like it was designed in Vietnamese — and the English like it was designed in English.
2. **Interface language is a personal preference.** It changes chrome: menus, buttons, labels, messages, tooltips, placeholders, numbers, dates and relative times. New accounts and signed-out pages start in Vietnamese.
3. **Content keeps the language it was written in**: documents, quotes, citations, assistant answers, suggested questions, user input and workspace-authored names (kho tài liệu, concepts and schemes, spaces, document titles, custom roles, people).
4. **No mixed-language sentence.** A sentence is either fully localized or fully content. English fragments inside a Vietnamese sentence are defects (the most common one today is server text inside a localized template, audit `L-04`).
5. **Context over strings.** A message is identified by *what it means where it appears* (a semantic key), so the same English word can have different Vietnamese wordings in different places ("Mở" the verb, "Đang mở" the state).

## 2. How strings get on screen

| Aspect | Web (`apps/web`) | Preview (`apps/ux_preview`) |
| --- | --- | --- |
| Source | Typed catalogs, Vietnamese and English side by side (§3) | Screens written in English (the English UI copy) |
| Vietnamese | The catalog's `vi` messages | `scripts/i18n/vi.js`, an English-keyed dictionary applied by a `MutationObserver` before paint: exact strings, then `{0}` patterns (≥ 3 letters of real words, ≥ 8 when the string starts and ends with a placeholder), longest first, captured values translated recursively (depth ≤ 2), `" · "` segments independently, `need{1}`-style plural suffixes dropped |
| Server render | The `bomesh.lang` cookie's language; `<html lang>` follows it | — |
| Content guard | Content is never in a catalog | `translate="no"` subtrees, `SKIP_SEL` and the workspace-names guard (§10) |
| Server text | `serverText()` + `src/i18n/vi.ts` in Vietnamese; as sent in English | — |
| Formatters | `lib/format.ts`, locale of the language being rendered (`vi-VN` / `en-US`) | `util.js`, `S.lang` |
| Switching | `setLanguage()` (§12) | `setLang()` (§12) |

Mobile: `apps/mobile` does not exist in this repository; it adopts the catalogs when it is created.

Why the web stopped deriving Vietnamese from English (2026-11-22 review): every Vietnamese string had been a translation keyed by the English text, so it inherited English sentence shapes (14 "bởi" passives, 119 "của bạn"), one English word got one Vietnamese word everywhere regardless of context ("People"/"Everyone" → "Mọi người"; "Clear" → "Xóa" beside real deletes), sentences assembled from English fragments forced English word order, and names were translated rather than chosen ("bộ sưu tập", "kiểm duyệt", "xuất bản"). A DOM translator also showed English, Vietnamese or a mix on reload.

## 3. Architecture: typed bilingual catalogs

### 3.1 Decision

| Option | Verdict | Why |
| --- | --- | --- |
| **Typed TypeScript catalogs, Vietnamese source, English beside it** (§3.2) | **Chosen** | Each language written natively with full sentences and its own grammar (values can be functions); semantic keys give context; TypeScript fails the build when English lacks a key or a parameter; the server renders the right language; area catalogs stay in their route chunks; zero dependency |
| DOM translator keyed by English (the earlier web) | Rejected | Vietnamese stays derived from English; no context; wrong-language flash on load |
| `next-intl` 4 (≈ 13 KB gz; ICU; App Router) | **Revisit trigger** | Adds ICU plural/select and extraction; adopt if a third language or heavy pluralization arrives — the catalogs' key structure carries over |
| `react-i18next`, `react-intl` | Rejected | Same migration as next-intl with a weaker App Router fit |

### 3.2 Design

```text
apps/web/src/i18n/messages/
  index.ts      Lang ("vi" | "en"), LOCALES, LANG_NAMES, LANG_COOKIE, defineMessages(vi, en), Messages, Msg, core
  vi.ts, en.ts  the shell-wide catalog (common, time, language, nav, state, studio, knowledge, auth); en typed Messages
  <area>.ts     one catalog per area: `export const workText = defineMessages(vi, en)` (chat, work, platform, …)
apps/web/src/lib/i18n.ts
  useMessages() / useMessages(catalog)   the active catalog in a component
  textOf() / textOf(catalog)             the same outside render (handlers, toasts, helpers) — never at module level
  setLanguage(lang), onLanguageChange, activeLang, serverText, tr
apps/web/src/app/layout.tsx              reads the cookie: <html lang>, generateMetadata, <Providers lang>
apps/web/src/app/providers.tsx           LanguageProvider (state, other tabs) + React Aria I18nProvider (LOCALES)
apps/web/src/components/shell/LanguagePicker.tsx   chooseLanguage (with Undo) and the pickers (§12)
```

- **Values** are strings, or functions for anything with parameters or counts: `archived: ({ name }: { name: string }) => \`Đã lưu trữ “${name}”\``. Vietnamese and English write each sentence their own way; no shared sentence skeleton.
- **Keys** are semantic and grouped by screen, lowerCamelCase in English identifiers (code stays English; copy is in the catalogs).
- **Area catalogs** are imported only by their area's code, so their copy loads with the area; the shell-wide catalog loads with the app. A string used by several areas lives in the shell-wide catalog.
- **Data modules** (navigation tables, lifecycle/status tables) store message *keys* or accessors (`Msg`), never display strings; components resolve them with `useMessages()`.
- **Formatters** (`lib/format.ts`) follow the language being rendered; `plural(n, "document")` takes the English singular (Vietnamese counter noun from `src/i18n/nouns.ts`, English plural by rule or `EN_PLURALS`).
- **HeroUI/React Aria built-in strings** (date pickers, "Close" labels) come from their own locale (`LOCALES[lang]` via the I18nProvider), not from the catalogs.
- **Interface text never lives in components.** No Vietnamese letters outside `src/i18n/` except lines marked `// i18n-exempt: <reason>` (Vietnamese that *matches content*: commentary filters, stop words, diacritic folding); a test enforces it.

### 3.3 Tooling

1. **Type check**: `defineMessages(vi, en)` and `en: Messages` make a missing key or parameter fail `tsc`.
2. **Catalog tests** (`apps/web/tests/messages.test.mts`): no retired Vietnamese term ([language §2.7](product-language-guidelines.md#27-retired-terms-must-not-appear-at-release)) in the shell-wide catalog; the glossary's terms in both languages; no Vietnamese letters in any English value (placeholders showing example content excepted); curly ’ “ ” and the single … in English; every message renders its values in both languages; no interface text outside the catalogs (`// i18n-exempt: <reason>` covers the statement after it).
3. **Legacy dictionary checks** (`i18n-terms.test.mts`) for the server-text dictionary and the preview's `vi.js`: retired terms, placeholder parity.
4. **Error/notification catalog** for server-originated text (§7).

## 4. Writing strings

Code-review rules for every new or changed string, in the web catalogs and the preview alike; write the Vietnamese entry first, then the English one.

| # | Rule | Don't | Do |
| --- | --- | --- | --- |
| 1 | **Whole messages.** A sentence is one string with placeholders | `` `Shown to anyone whose role doesn’t have its own (${plural(n,"role")} do).` `` | Two strings: "Shown to anyone whose role doesn’t have its own." + a separate count chip |
| 2 | **No conditional fragments inside a sentence** | `` `${n === 1 ? "is" : "are"} waiting… Process ${n === 1 ? "it" : "them"}` `` | `n === 1 ? "1 submission is waiting to be processed." : \`${n} submissions are waiting to be processed.\`` |
| 3 | **Placeholders carry real words around them** (the pattern needs ≥ 3 letters) | `` `${count} · ${label}` `` as a sentence | Independent " · " segments, each translatable alone |
| 4 | **No case transforms on UI text** (`toLowerCase`, `toUpperCase`, capitalization regexes) | `` `edited by you ${rel(t).toLowerCase()}` `` | "Edited by you · {time}"; a relative time inside a sentence uses `relInline()` (web `lib/format.ts`: "đã gửi vừa xong", never "Đã gửi Vừa xong") |
| 5 | **Counts use a catalog function or `plural()`**, never `(s)` or slashes; `plural()` takes the English singular (register its Vietnamese noun in `VI_NOUNS`, an irregular English plural in `EN_PLURALS`) | "1 document(s)", "it/them" | `t.documents(n)` / `plural(n, "document")` |
| 6 | **One English string, one meaning** (homographs: [language §2.8](product-language-guidelines.md#28-homographs-when-one-english-word-needs-two-meanings)) | "Joined" for a date column and an event | "Join date" / "Joined {space}" |
| 7 | **Consistent punctuation in keys**: curly ’ “ ” and the single-character … | `It's`, `...` | `It’s`, `…` |
| 8 | **Names inside sentences are placeholders**, never translated (§10) | Building "You joined Home" where "Home" is a space name and gets translated | `You joined {0}` with the guard (§10) |
| 9 | **Server text never inside a localized template** | `` `Failed at ${step}: ${error.message}` `` | `Failed at {step}: {localized reason}` from the catalog (§7) |
| 10 | **No UI labels inside backend messages** | Backend: "…process it with Read text in images" | Backend returns a reason; the client words it with the localized label |
| 11 | **Every user-visible string ships in Vietnamese and English in the same change** — a catalog entry (`vi` + `en`); preview copy in English with its `vi.js` entry | Shipping one language and translating later | Catalog entry; CI passes |
| 12 | **Accessible names are strings too** (`aria-label`, `title`, `alt`, progress labels) | `label = "Progress"` hard-coded | `m.common.progress` |
| 13 | **One text node per sentence in JSX.** `{a} of {b}`, `Submitted {rel}` or `to <Link/>` split the text the translator sees | `<span>{v.resubmitted ? "Resubmitted" : "Submitted"} {rel(at)}</span>` | `` <span>{`Submitted ${relInline(at)}`}</span> ``; names stay in their own `translate="no"` element |
| 14 | **Bare counters are language-neutral**: position and progress counters with no words use `n/m` ("1/3"), never "1 of 3"; ranges with words use a catalog function (`m.common.range`) | `` `${i + 1} of ${n}` `` | `` `${i + 1}/${n}` `` |
| 15 | **Truncated text has a tooltip**: whatever is cut with an ellipsis (chips, names, card titles) carries its full text in `title`; chips stay one line | A long concept chip wrapping onto two centered lines | `.concept-tag` ellipsis + `title={name}` |

## 5. Catalog organization

The shell-wide catalog (`messages/vi.ts` + `en.ts`) holds what the shell and several areas share:

| Key | Contents |
| --- | --- |
| `common` | Shared words and patterns: all, loading, ranges, results |
| `time` | Relative times and durations (`lib/format.ts`) |
| `language` | The language picker |
| `nav` | Sidebar, groups, route titles, section labels |
| `state` | Every status chip of PL §2.4 (publication, processing, verification, lifecycle) |
| `studio`, `knowledge` | View and facet labels shared by several screens |
| `auth` | The sign-in gate and its landings |

Each area has its own catalog file (`messages/<area>.ts`, split as `<area>-<screen>.ts` past ~700 lines per language): `shell`, `ui`, `lib`, `auth-pages`, `chat`, `projects`, `artifacts`, `browse`, `map`, `knowledge`, `knowledge-core`, `reader`, `library`, `collections`, `curation`, `curation-core`, `review`, `taxonomy`, `ingestion`, `work`, `spaces`, `requests`, `shares`, `inbox`, `onboarding`, `search`, `people`, `workspace-settings`, `assistant-settings`, `activity`, `overview`, `platform`, `platform-ops`.

- A string used by several areas lives in the shell-wide catalog; areas never redefine it.
- Glossary terms appear in the catalogs exactly as in PL §2, in both languages; a term change is a catalog change plus a retired-term entry.

## 6. Plurals and counts

- Catalog: counts are message functions per language — `vi: documents: (n) => \`${fmtNum(n)} tài liệu\``, `en: documents: (n) => n === 1 ? "1 document" : \`${fmtNum(n)} documents\``. Vietnamese nouns don't inflect; never port English plural logic into Vietnamese.
- `plural(n, "document")` (web `lib/format.ts`, preview `util.js`): Vietnamese shows the counter noun from `VI_NOUNS`, English the plural by rule (+s, +es, y → ies) or `EN_PLURALS`. A noun missing from `VI_NOUNS` leaks English ("3 sign-ins") — add it.
- Zero is a sentence, not a count: "No documents yet" / "Chưa có tài liệu nào", not "0 documents".
- If ICU is adopted later: write Vietnamese messages with only `other` (plus `=0` when zero needs its own sentence). CLDR 49 added a `one` category for `vi` (0 and 1) while older runtimes report only `other`; writing only `other` works on both.

## 7. Server-originated text

Server messages are English and user-safe for API clients and logs. In the UI they are **never shown raw**; the client localizes from stable identifiers.

| Source | Identifier | Client behavior |
| --- | --- | --- |
| API errors (`google.rpc.Status`) | `ErrorInfo.reason` (e.g. `VISION_MODEL_UNAVAILABLE`, `CANDIDATE_NOT_PROCESSED`, `ITEM_TYPE_MISMATCH`, `LAST_ADMIN`) + `metadata` | `errors.ts` catalog maps reason → message with placeholders from `metadata`; fallback by status family ([feedback §7.2](feedback-design-system.md#72-what-an-error-says)) |
| Field violations | `BadRequest.fieldViolations[].field` | Inline field errors; the description is used only if the catalog has no entry for the field+reason |
| Processing failures | `IngestionTask.errorClass` (provider-neutral category already stored, `ingestion_run_items.error_class`) | Catalog maps error class → reason + fix action; the run item's free-text message is not displayed |
| Notifications | Notification type + parameters | Catalog maps type → title/body. **Open decision**: the Inbox renders server-authored English text today (`modules/inbox/model.ts:23`); localizing it needs a `type` (and parameters) on the notification resource — a contract change in `backend/docs_design` |
| Activity events | Event `action` (method name) + target | Client sentences per action (already the pattern in the preview) |

Backend rules: messages never contain internal IDs (`user:{id}`), provider error text, or UI labels; every user-facing failure carries a `reason`. New reasons are added to `api_design.md`/`openapi.yaml` with the change.

## 8. Locale formatting

All formatting goes through `lib/format.ts` (web) / `util.js` (preview) with the interface locale (web: the language being rendered, `LOCALES[activeLang()]`). Never `toLocaleString("en-US")`, never hand-built date strings, never a second copy of the locale logic.

| Kind | EN (`en-US`) | VI (`vi-VN`) | Function |
| --- | --- | --- | --- |
| Integer | 1,234 | 1.234 | `fmtNum` |
| Decimal | 1.5 | 1,5 | `fmtNum` |
| Compact | 1.3K / 1.3M | 1,3 N / 1,3 Tr | `fmtCompact` |
| Percent | 65% | 65% | `fmtNum` + "%" (no space) |
| File size | 1.5 MB | 1,5 MB | `fmtSize` (**Change**: use locale decimals) |
| Date | Nov 22, 2026 | 22 thg 11, 2026 | `fmtDate` |
| Date + time | Nov 22, 2026, 2:05 PM | 14:05 22 thg 11, 2026 | `fmtDateTime` |
| Relative | Just now · 5 min ago · Yesterday · 3 days ago | Vừa xong · 5 phút trước · Hôm qua · 3 ngày trước | `rel` (switches to the date after 7 days) |
| Duration | 42 s · 3 min 12 s · 2 h 5 min | 42 giây · 3 phút 12 giây · 2 giờ 5 phút | `fmtDuration` |
| Lists | A, B, and C | A, B và C | `Intl.ListFormat` |

Times are shown in the viewer's time zone. Relative times are never lower-cased by code: `relInline()` returns the mid-sentence form ("đã gửi hôm qua", "sent yesterday") from the catalog's `time` messages.

## 9. Vietnamese style

Based on the Microsoft Vietnamese Localization Style Guide and the product's existing dictionary.

1. **Address the person as "bạn".** Use "chúng tôi" only when the system is at fault. Never "người dùng" when speaking to the person.
2. **Imperatives: "Hãy" + verb or a bare verb.** "Vui lòng" only for formal requests that matter (sign-in, security, personal-data removal). Today 7 values use "Vui lòng" (e.g. `vi.ts:5253`).
3. **Failures: "Không … được"** — "Không lưu được thay đổi.", "Không tải được tài liệu.", "Không mở được {0}." Use **"Không thể"** only for genuine inability or permission ("Bạn không thể xóa cộng đồng này vì…"). Avoid **"thất bại"** and **"không thành công"** in person-facing text (today: 21 values contain "thất bại", including the state "Xử lý thất bại"; 40 values start with "Không thể", many of them failures). Use "lỗi" only as the noun "error".
4. **Success: "Đã" + verb + object** ("Đã lưu trữ kho tài liệu", "Đã sao chép"). Never "thành công".
5. **In progress: "Đang" + verb + "…"** ("Đang lưu…", "Đang xử lý 3/12 tài liệu").
6. **Capitalization:** only the first word of a sentence or label, plus proper names (Việt Nam, BoMesh). Never Title Case.
7. **Punctuation:** no space before `. , : ; ! ? ) ] }`; no comma before "và"/"hoặc"; curly quotes with the closing quote before the period or comma (“Q3”.); en dash for ranges (2–5); decimal comma, thousands dot.
8. **Terminology** comes only from the glossary ([language §2](product-language-guidelines.md#2-canonical-vocabulary-vietnamese-first)); in particular "không gian" appears only in "không gian làm việc" (*Workspace*; *Space* is "cộng đồng"), "Gỡ" ≠ "Xóa", "Lưu trữ" means *Archive* only.
9. **Keep English** only for product and vendor names, file types (PDF, DOCX), standard acronyms people use (AI, URL, email, ID shown to admins) and keyboard keys.
10. **Don't translate content** that appears inside chrome patterns: names arrive as placeholders.
11. **Active voice, no English passives.** "Do {0} tải lên", "{0} đã chọn" — never "Được chọn bởi {0}", "Tải lên bởi {0}" (14 values today).
12. **No "của bạn" in labels and titles.** Navigation and headings drop the possessive ("Cộng đồng", not "Cộng đồng của bạn"); keep it in sentences only when it disambiguates (119 values today).
13. **Natural word order and Vietnamese sentence shapes.** Write the Vietnamese sentence first, then the English; never mirror an English clause order ("Đây là những việc sắp tới" not "Đây là những gì sắp tới trong…").

### 9.6 Glossary enforcement

The catalog tests (§3.3) verify that every retired VI term in [language §2.7](product-language-guidelines.md#27-retired-terms-must-not-appear-at-release) is absent from Vietnamese strings (catalogs, the server-text dictionary and the preview's `vi.js`), with a short allow-list for content examples, and that the glossary's fixed terms are the catalog's.

## 9b. English style

English is written for English readers, with the same meaning as the Vietnamese and the English column of the glossary ([language §2](product-language-guidelines.md#2-canonical-vocabulary-vietnamese-first)); the UX preview's English is its reference.

1. **US English, sentence case** for everything — titles, buttons, tabs, menu items, chips; product places as in the glossary (*Knowledge Studio*, *Browse*). Never Title Case.
2. **Speak to "you"**; "we" only when BoMesh is at fault. No "please" except sign-in, security and personal data.
3. **Success:** what happened, past tense — "Saved", "Collection archived", "Copied". Never "Successfully …".
4. **Failures:** "Couldn’t save changes.", "Couldn’t load documents."; "can’t" only for real inability or permission ("You can’t delete this space because…").
5. **In progress:** "Saving…", "Processing 3/12 documents…".
6. **Buttons and menu items** start with a verb ("Add source", "Request access"), no period. Sentences end with a period; labels don't.
7. **Punctuation:** contractions are fine (it’s, can’t, you’ll); curly ’ “ ”, the single …, en dash for ranges; no serial comma in written copy ("A, B and C"), as in the preview.
8. **Counts inflect** (`n === 1` or `plural()`); zero is a sentence ("No documents yet").
9. **Same meaning, English shape:** add nothing, drop nothing, never mirror the Vietnamese word order; short controls stay about as short as their Vietnamese.
10. **Names stay as written** (placeholders), as in Vietnamese.

## 10. Content guard

- Content never enters a catalog: names inside interface sentences ("You joined {space}", "Shared by {owner}") are parameters, shown as written.
- Preview: mark content regions `translate="no"` (answers, user messages, document pages, citation quotes, suggested-question chips, user input — `SKIP_SEL`); the translator also skips a captured value equal to a workspace record name (collections, spaces, concepts, people, workspace) outside chrome. Never wrap a placeholder value in `<span translate="no">` inside a sentence: it splits the text node and defeats pattern matching.
- Web: interface text and content are separate by construction; `translate="no"` stays on content to keep browser translation off it.

## 11. Fallback and missing translations

| Case | Behavior |
| --- | --- |
| A key or parameter missing in one language | Impossible: `tsc` fails (§3.3) |
| Pattern partially matches | Whole-string fallback to English (never half-translated) |
| Server-text dictionary chunk fails to load (Vietnamese) | Catalog strings stay Vietnamese; server text shows as sent; retry on next navigation |
| Server message without a catalog entry | Localized status-family fallback ([feedback §7.2](feedback-design-system.md#72-what-an-error-says)); raw text only in logs |
| Unknown locale stored | Vietnamese (the default) |

## 12. Language switching

- Default: **Vietnamese** for new devices, new accounts and signed-out pages. Where to switch: Preferences → Language (one segment per language), the account menu (*Language* with its current value, a submenu), the sign-in pages (a picker opposite the logo), the command palette (*Switch to English* / *Chuyển sang Tiếng Việt*); in the preview also the prototype bar. Each language is named in itself (*Tiếng Việt*, *English*). Persisted in the `bomesh.lang` cookie (so the server renders the right language), localStorage (other tabs follow) and the account's preferences (`languageCode`); the device choice wins when set, and a device without one adopts the account's.
- Switching applies immediately to the whole interface with an Undo toast — the only toast where the action is to revert a preference.
- `<html lang>` follows the interface language (screen readers and hyphenation depend on it). Content blocks keep their own language; when known, set `lang` on content containers.
- Nothing remounts: components re-render in the new language, so open state and unsaved input survive the switch.

## 13. Layout and typography

- Vietnamese text measured on the current dictionary: overall 1.10× English; labels ≤ 10 characters: median 1.17×, 90th percentile **1.89×**. Design short controls (buttons, chips, tabs, segmented controls) for **+90 %**; never fixed widths for labels; truncation only with a tooltip of the full text.
- Diacritics stack above and below: don't clip text with tight `line-height` or `overflow: hidden` on one-line labels; use the token line heights.
- Test every new screen in Vietnamese and in English at 390 px.

## 14. Translation quality and review

- **Who**: a fluent Vietnamese product reviewer approves new and changed Vietnamese entries, an English product writer the English ones, in each change that adds UI.
- **Checklist per entry**: matches the glossary; natural Vietnamese (read aloud): "bạn", "Hãy", "Không … được", "Đã …" patterns; natural English per §9b; placeholders preserved and grammatical in context (check what each value holds); no other language left except allowed names; fits the control at 1.9×.
- **Screens, not strings**: review in the running UI (preview `#` routes or web) in each language, because the same key appears in several contexts.
- **Regression**: the QA checklist in [implementation-plan.md](implementation-plan.md#63-checklist) runs for every release.
