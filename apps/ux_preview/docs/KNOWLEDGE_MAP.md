# Knowledge map — the Knowledge Atlas

The knowledge map (`/knowledge/map`, opened from the map button in Knowledge's header; the sidebar keeps Knowledge selected) shows how a workspace keeps its knowledge. BoMesh is a platform: each workspace is an organisation with its own way of keeping documents. The map shows that whole structure on one canvas, the **Knowledge Atlas**: the workspace and every document the person can read, drawn through a **lens** — one of the workspace's classification schemes (Lĩnh vực, Nghiệp vụ, Loại tài liệu, Đối tượng…; by default the first) or its collections. Through Lĩnh vực a university reads Công nghệ thông tin › AI & học máy › Thị giác máy tính › documents; through its collections it reads Faculty › Academic department › Program group › Major › documents, and a company Area › Section › Subsection › Folder. In a few seconds it answers:

1. **What does this workspace know, and how is it organised?** One tinted territory per top concept (or collection); fit the atlas to see them all, named large.
2. **Where is the thing I need?** Open a branch, find a name, or go straight to a territory.
3. **Which document should I open?** Documents follow one standard order in every group and show what helps choose: verified, new.

| Page | Owns | Identity |
| --- | --- | --- |
| **Knowledge** (Browse) | The landing; searching inside documents, filtering, previewing and reading ([KNOWLEDGE_HUB.md](KNOWLEDGE_HUB.md)) | Find & explore |
| **New chat** | Asking, with your role's starters and what you just read ([NEW_CHAT.md](NEW_CHAT.md)) | Ask & understand |
| **Knowledge map** | The structure of the workspace's knowledge, and a path to every readable document in it | Map & navigate |

```text
Knowledge map (page--canvas)
├── [W] Knowledge map                            [🖼 Map background] (tenant.manage) [✎ Edit structure] (editors of what the lens draws, top row)
│       117 documents you can read · 12 top concepts · 9 not classified · 13 updated in the last 30 days
└── Atlas (fills the rest of the page)
    ┌ [⌕ Find in the map] 117 documents  Lĩnh vực ▾ │ ☰ Hide documents · ⇕ Expand all · ⇳ Collapse all · Go to ▾ ┐            ┌ Inspector ┐
    │                                                                                                                         │ (selected)│
    │  [WORKSPACE Trường Đại học UTE]                                                                                         └───────────┘
    │   │
    │   ├─ lane 1 ──────────────────────────────┬─ lane 2 ─────────────────────┬─ lane 3 ─────────
    │   │ ░ Công nghệ thông tin ░░░░░░░░░░░░░░░ │ ░ Điện – điện tử ░░░░░░░░░░ │ ░ Cơ khí ░░░
    │   │ [▣ LĨNH VỰC Công nghệ thông tin 41 ⊖]─┬─[▤ 4 documents: 3 rows · +1 more]
    │   │                                       ├─[⧉ AI & học máy 21 ⊖]─┬─ [PDF] Thị giác máy tính nhập môn
    │   │                                       │                       └─ [⧉ Thị giác máy tính 6 ③]   (folded)
    │   │                                       └─[⧉ Mạng máy tính 3 ⊖]─── [DOCX] …
    │   └─ ░ Kinh tế ░ …        ░ Giáo dục ░ …             ⋯ ┆ ◌ Not classified 9 ┆ (neutral, dashed)
    └ ◈ Each coloured territory is a top concept of Lĩnh vực. · A document filed under several … · ✓ New   [− 100% + │ ⤢ ↺] ┘
```

## The atlas

### Lens
- **View by** is one ghost menu button in the toolbar, right after the search field and count, showing the current lens (`Lĩnh vực ▾`, tooltip *View by*). The menu lists every classification scheme in position order with its scheme icon, a separator, then **Collections**. Authority schemes (org units, programs, courses) are never lenses.
- Default: the lowest-position classification scheme with a published concept (Browse's default lens); none → Collections.
- Kept per workspace (preview `ui('atlas').lens[ws]`; web localStorage `bomesh.atlas.lens.{ws}`). Switching clears the selection, keeps the search (it re-runs against the new lens) and the folding (keyed by node id; concept ids never collide with item ids), and fits the atlas.
- Both lenses build the same tree shape (`{ id, kind: collection | concept | unclassified, name, desc, depth, docs, kids, count, root, tone }`) and share one layout, folding, clusters, semantic zoom, selection, search, keyboard, background and zoom bar.

### A classification lens
- **Territories = top concepts** of the scheme holding at least one readable published document, in the scheme's concept order. Accent = the top concept's `color`, else the stable hashed concept colour (`conceptLook(id).color`, the colour Browse uses).
- **Nodes = published concepts with ≥ 1 document**; children are narrower concepts. A concept with several broader ones is drawn once, under its **first** broader (the `conceptPath` convention); the inspector lists the others under *Also under*.
- **Documents at a concept**: accepted labels on it, except documents that also show under one of its drawn narrower concepts. A document with several labels in the scheme appears under each of its concepts; counts are distinct documents per subtree (labelled twice in one subtree = counted once).
- **Not classified**: a last, neutral territory (no colour, dashed hairline, readable) with one node holding the documents without an accepted label in the scheme; drawn only when it has documents; no way into Knowledge.
- No locked territories: a collection the caller cannot read contributes no documents.

### The Collections lens
The canonical Item hierarchy (`backend/docs_design/item_model.md` §4.1–4.3): the workspace, root **collections** (access boundaries), nested collections (**folders**) and **documents**. Every Item has exactly one canonical parent, so every document appears once, where it lives. Item links and space materials are references and are not drawn.

### Visual language
- **Identity vs territory.** A node's icon and label say *what* it is. Collections lens: workspace = landmark, faculty = building, academic department = network, program group = layers, major = graduation cap, administrative office = briefcase, forms = clipboard, folder = folder; enterprise levels: area = library, section = layers, subsection = network. Classification lens: the concept's own icon, else its nearest broader one's (`conceptLook(id).icon`); Not classified = dashed circle. Its accent says *whose* it is: each territory's colour (`kb.color` or the top concept's colour) tints its band, its connectors, its icon tiles and its root node. Colour never identifies a type.
- **Organisational nodes** (240 × 60): icon tile, small uppercase type line, a two-line name, the distinct document count of the subtree, and a handle on the right edge (− to fold, the number of hidden groups to open). The type line is the level label for collections and folders, the **scheme name** on top concepts (LĨNH VỰC) and absent on narrower concepts — never a guessed level word. A territory's root fills its icon with its colour.
- **Documents** are lighter (264 × 38): file icon, title, marks (✓ verified · New = changed in 14 days). More than three in one place become a **cluster** card: *N documents*, the first three, *+N more* (all, in place; *Show fewer*). Search always draws every match one by one.
- **Connectors** are rounded orthogonal lines in the territory's colour, 1.25 px at any zoom; the hovered node's path and the selected node's path are drawn solid; everything outside a selection dims (never hides).
- **Territories** are faint tinted bands with a hairline in the territory's colour, its mark (the collection's letter, or the concept's icon on its colour), its description (the concept's definition), and *Open in Knowledge* (the collection in Browse, or Browse filtered to the concept). A collection you can see but not read is a dashed territory with a locked node (*Request access* in the inspector); nothing inside it is drawn. *Not classified* is dashed and neutral, without a link.
- **Canvas**: a soft off-white surface with a dot grid that pans and scales with the view, optionally over the workspace's [map background](#map-background). The chrome floats on a blurred surface.

### Map background
Each workspace can show its own image behind the atlas, e.g. a campus illustration for Trường Đại học UTE. It is identity, not content.

**What everyone sees**
- The image is fixed behind the canvas (cover, centred). It never pans or zooms, so it never competes with the tree.
- A wash in the HeroUI theme's colours sits over the image: the page background (`--background`), tinted 10 % with the theme accent (`--accent`). The image therefore always matches the theme: it darkens in the dark theme and takes the accent's hue when a workspace or person changes it in Appearance.
- Photos are busy (leaves, windows, people), so lower strengths also blur and desaturate the image into a soft colour field. The place stays recognisable, but its detail never competes with nodes.
- **Strength** is a single value from 0 to 100 (default 25). The admin sets it with a slider; one CSS variable (`--s`) drives everything, continuously:

  | Strength | Wash | Blur | Saturation |
  |---|---|---|---|
  | 0 | 96 % | 8 px | 0.4 |
  | 25 (default) | 87 % | 6 px | 0.55 |
  | 100 | 60 % | 0 | 1 |

- The dialog preview and the Settings thumbnail scale the blur to their size (`--blur-k`).
- Checked with a real campus photo (3264 × 1836, trees in front of the main building) at 0, 25, 60 and 100, and with the teal accent: every node and connector stays readable.
- Over an image the canvas stops looking like a whiteboard (`.atlas.has-bg`):
  - the dot grid is not drawn;
  - territories become a translucent tinted veil (about half opacity, slightly stronger hairline) instead of an opaque board;
  - the image reads across the whole map.
  - Nodes, clusters and connectors stay on top, unchanged.
- Workspaces without an image keep the plain canvas.

**Who changes it, and where**
- Workspace admins (`tenant.manage`) change it from two places, both opening one dialog:
  - the **Map background** icon button in the map's header, next to *Edit structure*;
  - Settings → Workspace setup → **Map background** (thumbnail, file name, "Strength 25 %", who changed it and when).
- **The dialog shows the result before saving.** Its preview draws the image under its wash, plus the workspace and its first collections as nodes, so the admin sees exactly what people will read. Dragging the strength slider updates the preview live, with no re-render.
- **Adding an image:**
  - Empty: a dashed drop zone with *Choose image*.
  - Set: the file name and size, *Replace*, the **Strength** slider (HeroUI Slider: label and value "25 %", ends *Subtle* · *Vivid*, step 5) and *Remove* in the footer.
  - Accepted: JPG, PNG, WebP or SVG, up to 10 MB.
  - Photos are scaled to at most 1,920 px wide (JPEG, quality 0.75, about 400 KB) before they are stored.
  - An image under 1,200 px wide gets a soft warning that it may look soft on large screens.
  - Wrong type or size: an inline error; the current image stays.
- **Saving** applies to everyone in that workspace only, with Undo, and writes an audit entry ("Changed the knowledge map background").
- **Seed:** UTE ships with `assets/map-backgrounds/ute-campus.svg` (Subtle). The other demo workspaces have none.

### Layout
- A tidy left-to-right tree per territory (own layout code; a few hundred nodes lay out in about a millisecond, no graph library). A parent sits level with its first child, so every branch starts at its top and reads down; documents come first in a group, then folders. Uneven depths, documents at any level and long names are handled by fixed box sizes and per-subtree heights.
- Territories fill **lanes** under the workspace node (1st, 2nd, … then back to the first), as many as make the atlas about as wide as the canvas; the workspace's bus runs along the top and down each lane's spine. The lane count is kept per workspace, lens and canvas shape, so opening and folding never moves a territory to another lane.
- **Folding**: boxes from depth 3 down start folded (folders inside folders; narrower concepts of narrower concepts); *Expand all* opens everything, *Collapse all* folds every non-root box and fits the atlas. Folding a box keeps it exactly where it was on screen (the view shifts to compensate); nothing recentres.
- **Order inside a group**: overview-style titles first (Overview, Introduction, Giới thiệu, Tổng quan…), then the most opened (popular), then by title. No admin pick changes this order. Folders: curated order, then name.
- **Levels** (Collections lens): each workspace names its levels once (Settings › Workspace setup › *Knowledge map levels*; Campus = Faculty, Academic department, Program group, Major, Administrative office, Forms; Enterprise = Area, Section, Subsection, Folder). The first four name depths 1–4; a collection or folder may carry any other label of the list. The legend shows the levels in use as a path, and *Also:* the other labels.
- **Legend** (classification lens): the scheme icon and *Each coloured territory is a top concept of {scheme}.*, then — only when the scheme allows more than one label (`maxLabels` unset or > 1) — *A document filed under several concepts appears under each.*, then the marks.
- **Meta line**: Collections — *N documents you can read · N collections · N levels · N updated in the last 30 days*; classification lens — *N documents you can read · N top concepts · N not classified* (when > 0) *· N updated in the last 30 days*.

### Semantic zoom
Box sizes never change, so nothing moves when the level changes.

| Zoom | Shows |
| --- | --- |
| Far (< 55 %) | Structure: each territory's name large across its top, node icons, one-line titles scaled up to stay legible, counts; documents as slim tinted bars, clusters as their count |
| Normal | Type lines, two-line names, counts, handles, clusters with three documents, marks |
| Near (≥ 135 %) | Adds each document's age under its title |

## Interaction

| Do | Result |
| --- | --- |
| Drag the canvas · scroll · Shift + scroll | Pan (vertical / horizontal) |
| ⌘/Ctrl + scroll · trackpad pinch · two-finger pinch | Zoom around the pointer (20–200 %) |
| Keyboard on the canvas | Arrows pan (Shift: further), + / − zoom, 0 = 100 %, 1 = fit, Esc clears the selection |
| Hover a node | Its path back to the workspace lights up |
| Select a box | Highlight with its path and subtree; the rest dims; the **inspector** opens (header: type line, name, a quiet *Focus* icon that centres the box, ×; then path, counts, description, the first five documents here; one action, *Open in Knowledge*, and for editors a link *Edit in Studio*). Collections: Open → the collection in Browse; Edit → that collection's Contents on that folder (collection editors). Concept: the scheme name as type line, the concept path, *N documents · N narrower concepts*, its definition, *Also under …* when it has other broader concepts; Open → Browse filtered to the concept (`conceptHref`); Edit → Studio › Classification on that concept (`taxonomyHref(scheme, { node })`, taxonomy managers). Not classified has no action. Folding stays on the box's own handle (no Expand/Collapse button repeating it). Select again, ×, Esc or a click on empty canvas closes it |
| A box's handle | Fold / open that branch only |
| A document (node, cluster row or inspector row) | The existing document preview (the Reader from there) |
| *+N more* | The cluster shows all its documents in place |
| Find in the map | Narrows to titles and container names — folder or concept names (word starts; marks typed are matched exactly — "đơn" finds *Đơn xin…* not *động*); a matched document shows under each of its concepts; Enter centres the first match; nothing found → *Search in Knowledge* |
| Hide documents | Only the structure (an org chart of the workspace's knowledge) |
| View by ▾ | Switches the lens (see [Lens](#lens)) |
| Go to ▾ | Fits that territory — the lens's top concepts then Not classified, or the collections (opens it, clears the selection) |
| Zoom bar | − · level (click = 100 %) · + · Fit · Reset (view, folding and lanes) |

The view (pan and zoom) is kept per workspace; a first visit starts at 100 % (85 % on phones) at the top left.

## Trust and permissions

The atlas draws only from the published, readable, shared pool (`sharedPool()`) in readable collections: the same visibility rule as every other listing (`item_model.md` §6), whatever the lens. Personal collections are never drawn. A discoverable root the caller cannot read appears, in the Collections lens, as a locked territory with Request access; its folders, counts and documents are never shown. Hidden roots do not appear. A folder with its own access (Knowledge Studio → a collection → Contents) is not drawn for people it doesn't name, exactly as if it weren't there. Counts, levels, territories and the meta line come from what the caller can read, so two people may see different atlases of the same workspace. Folding and clusters only change what is drawn: search and Knowledge still find every document. The structure itself is edited where it lives — folders, their descriptions and kinds in Contents; concepts, definitions, colours and icons in Studio › Classification (*Edit structure* opens the one the lens draws).

## States and responsiveness

- **Loading**: the canvas with skeleton nodes. **Empty**: *Your workspace has no published knowledge yet* (Contribute when allowed, Browse knowledge). **Error**: Try again.
- **Layout**: the map is a canvas page (`.page--canvas`, [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) › PageLayout): the identity block, then the atlas fills the rest of the page; the page itself does not scroll.
- **≤ 1023 px**: the legend keeps only the levels (Collections) or the territory sentence (classification lens).
- **≤ 679 px**: the atlas runs edge to edge; the toolbar spans the top (search, View by, documents, expand, collapse); no legend; the inspector is a sheet over the bottom of the canvas; touch pans and pinches.
- Reduced motion: no glide on fit, focus or zoom buttons; no transitions on nodes or connectors.

## API

**Collections lens**: built from `ListItems filter=itemType=COLLECTION` (roots and folders, with `parentItem`, `documentCount`, `childCount`; locked roots come back LOCKED without counts) and the documents of each opened collection (`ListItems filter=parentItem=…`, `orderBy`). Not in the contract (recorded for `backend/docs_design`): the workspace's level vocabulary (`Workspace.settings` *knowledge map levels*), a collection's level label and a folder's curated `order` — the web therefore types roots *Collection* and nested collections *Folder*.

**Classification lens**: three reads with different freshness, no new endpoint. `PUBLISHED_DOCS` is the map's pool for every read (counts, documents, Find, the 30-day count): `itemKind = DOCUMENT AND document.collectionKind = STANDARD AND document.publicationState = PUBLISHED`, so documents in personal collections are never counted, exactly as the Collections lens never draws them.
1. **Structure** — the cached taxonomy (`useTaxonomy()`, shared with Browse, Studio and Home; 10 min): the scheme's published concepts. No extra ListConcepts.
2. **Counts** — one `SearchItems` per lens: `filter = PUBLISHED_DOCS`, `pageSize 1`, `facetSpecs [{ field: "document.concepts", prefixes: [scheme], limit: <published concepts in the scheme> }]`; facet values `{scheme}/{notation}` carry rolled-up distinct `documentCount`, `totalSize` = all published readable documents. In parallel one `SearchItems` with `PUBLISHED_DOCS AND NOT document.concepts:"{scheme}"` whose `totalSize` is Not classified. 60 s stale time, no placeholder across lenses. `Concept.documentCount` is not used (up to 10 min stale; readable, not published).
3. **Documents** — per concept container, lazily: `PUBLISHED_DOCS AND document.concepts:"{concept}"` plus `AND NOT document.concepts:"{child}"` per drawn narrower concept, `orderBy displayName`, one cluster's worth; Not classified: `PUBLISHED_DOCS AND NOT document.concepts:"{scheme}"`. A leaf's box size is its facet count; a concept with drawn narrower ones estimates `max(0, count − Σ children)` and re-lays out once its documents report the real number (only when a document carries two labels in one subtree).

The **map background** is `WorkspaceSettings.branding.mapBackground` (`api_design.md` §4, `openapi.yaml`): `strength` (0–100, default 25) plus output-only `imageUri` (signed, short-lived), `fileName`, `widthPixels`, `heightPixels`, `updateTime` and `updater`, read with GetWorkspaceSettings by every member. The image is set with `POST …/settings:uploadMapBackground` (multipart, one `file`: JPEG, PNG or WebP ≤ 10 MB; the client rasterizes SVG and scales to ≤ 1,920 px wide JPEG first); the strength with UpdateWorkspaceSettings `updateMask=branding.mapBackground.strength`; removing is `updateMask=branding.mapBackground` with no value. All need `workspaces.updateSettings`. The wash colours come from the client's theme, never from the server.

Loading: one structure read plus the counts draw the whole map, because box sizes come from the counts. A container's documents load only when its boxes come within a screen of the view **and** the zoom is not far (far documents are bars and cluster counts that need no titles), so *Fit* or *Collapse all* on a large workspace never fires one request per container; skeleton rows hold their place, so nothing moves when they arrive. Find in the map matches container names on the client and documents through `SearchItems` (titles and content, permission-filtered; documents not yet indexed are not found).
