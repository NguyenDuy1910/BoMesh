# Agent runtime execution model

One user request is one `TurnContext`, not one model request. The agent may
sample the model repeatedly, execute tools, record observations, and build a
new context before every subsequent sample.

```text
durable ConversationService history + TurnInput
                    │
                    ▼
              ConversationState
                    │
TurnContext ────────┼──────────── Capability and resource registries
                    ▼
              ContextManager
                    │
                    ▼
               StepContext
                    │
                    ▼
                ModelInput
                    │
                    ▼
                   Prompt / LLM
                    │
          ┌─────────┴──────────┐
          ▼                    ▼
      tool calls            final answer
          │
          ▼
  ToolOrchestrator
          │
          ▼
     observations
          │
          └───────────────► ConversationState → next step
```

## Ownership

- `ConversationService` owns persisted user and final-assistant messages. Its
  ordered history is supplied when a new agent turn begins.
- `ConversationState` owns the one ordered sequence of provider-neutral items
  visible while that agent turn runs: selected history, current user input,
  model messages, function calls, and function outputs. `TurnContext` does not
  duplicate these items.
- `TurnContext` owns mutable, turn-scoped runtime state: resource surface,
  counters, durations, evidence, citation references, and executed-call
  signatures. It is never a model request.
- `StepContext` is immutable and describes runtime state for exactly one model
  step: resolved settings, selected resource references, and visible tool
  names. It does not contain prompt text or conversation items.
- `ModelInput` is the exact provider-neutral context materialized for that
  step: instructions, selected ordered items, tool schemas, and settings. It
  projects to the protocol `Prompt` consumed by the transport.
- `ContextManager` decides what the model sees now. It initializes and compacts
  `ConversationState`, selects resources, composes instructions, and builds
  `StepContext` and `ModelInput`. It never executes a tool or runs the loop.
- `ToolOrchestrator` validates and executes only calls that were exposed by the
  originating immutable `StepContext`; results become observations appended to
  `ConversationState`.

Tools and resources are progressive capabilities. Resource metadata is included
only when relevant, while content remains behind explicit read/materialize
tools. Tool visibility is resolved again before every step from the current
turn limits and the caller's allowed capability names.

`context.build` traces the selected runtime snapshot and the ordered state
considered for it. Every `model.sample` trace contains the exact materialized
`Prompt`, including instructions, input items, tool schemas, settings, and the
previous-response lineage. Comparing adjacent model traces therefore shows the
effective context before and after each observation.

## File-work loop

The agent reaches Claude.ai/ChatGPT-grade file output through generic
primitives, skills and a verify loop — never through format tools. The model
decides how to inspect, plan, build and verify (taught by the base prompt's
`<file_work>` section and by skills); the harness owns only mechanics.

- **One resource concept.** A sandbox file is a resource like a document.
  `read_resource` / `inspect_resource` take an available resource id or a
  sandbox path (`~/…`, `/skills/…`); text comes back by line range, images and
  rendered PDF pages as image content through `ToolResult.model_content`
  (recorded as one user message after the tool outputs, so every transport
  carries it without adapter changes). Files change only through code
  (`run_shell`); `export_sandbox_file` is the present action. Adding a format
  never adds a tool.
- **File contract** (`execution.py` constants, enforced by the sandbox):
  `~/inputs/` read-only materialized resources, `~/work/` scratch and the
  command cwd, `~/outputs/` deliverables, `~/sources.json` sources,
  `/skills/` read-only skills. Only presented files become file artifacts;
  the one other way a turn makes an artifact is to ask the artifact service
  through the request-scoped `WorkCreator` port: `create_quiz` (CreateArtifact
  `QUIZ`) and `create_report` (CreateArtifact `DRAFT` with a `Report:` line).
  Neither writes content itself.
- **Output hygiene.** Every tool result is capped
  (`max_tool_result_characters`); a cut result names the spill file under
  `~/work/.tool-output/` holding the rest. stderr and exit codes stay verbatim
  so the model can correct itself. Sandbox tools are `repeatable`: the
  duplicate-call guard would otherwise block re-running a render after a fix.
- **Turn record.** `TurnContext.files` (`FileActivity`) records writes (from
  `run_shell` `changed_files`), views (`read_resource`) and checks (skill check
  scripts) on one monotonic sequence. A file is verified when it, or a page
  rendered from it, was read back after its last write — a script cannot see a
  column too narrow to read. `skills_read` records loaded skills.
- **Discovered resources.** What the conversation covers (`AgentContext.scope`:
  its collections and documents, or the caller's My files) is there from the
  first step. Documents a search found and the collections they
  live in join `TurnContext.resources` (`add_found_resources`); so does
  everything `find_resources` finds (`ResourceResolver.find`, catalog
  visibility, indexed or not; `add_resources`). Search returns the closest
  indexed passages; finding is how a task gets the user's own files, the latest
  of a kind or every document of a folder, then reads each to its end or copies
  it into the sandbox like an attachment.
- **Few verbs, no features.** Resource tools are `find_resources` (by facts),
  `inspect_resource`, `read_resource`. They take filters, never special cases:
  a new kind of resource is a new `RESOURCE_TYPES` value.
- **Hooks** (`hooks.py`) are format-agnostic and pluggable: `PresentCheck`s
  run inside the present action (opens via a skill's `verify` script, no
  internal IDs, verified after the last write); `TurnHook`s run when the model
  answers (outputs never presented, outputs never verified). A failure costs
  one of `MAX_NUDGES_PER_TURN` (2) corrective messages; after that the turn
  proceeds with a warning, so hooks can never loop.
- **Budgets** (`TurnLimits`): file-work turns get their own step, call and
  wall-clock limits. Spending one emits `RuntimeLimitEvent`, records a
  developer note, and leaves only the present action for a few calls, so the
  turn still presents valid outputs and says what is unfinished.
- **Context.** `ContextManager` elides before it evicts: old images, then old
  large outputs (first line + spill path), keeping the latest results and this
  turn's skill bodies; it steps down to 60 % of the budget so the cached
  prefix changes rarely.
- **Sources.** `sources.py` writes `~/sources.json` (`ref_N` → title, file,
  location, link) whenever the turn holds evidence the file lacks: before a
  round that uses the sandbox and after every round with a container bound,
  so files cite readable titles and links; `citation_stream.py` keeps
  rewriting `[[cite:ref_N]]` in chat.

## Skills

A skill (`skills/`) is format knowledge as data: a folder with `SKILL.md`
(YAML frontmatter `name`, `description`, optional `license`, `compatibility`,
`allowed-tools` and `metadata` — a string-to-string map whose recognized keys
are `file_extensions` (comma-separated) and `verify`) and optional `scripts/`,
`references/`, `assets/` — the open Agent Skills layout. Any other
frontmatter field or a non-string metadata value fails validation.

- `SkillMeta` / `Skill`: validated metadata plus lazy body and files.
- `SkillSource` (Protocol: `name`, `list()`, `materialize(name)`): where skills
  come from. `FilesystemSkillSource` reads a directory (built-ins live in
  `skills/builtin/`).
- `SkillRegistry(sources)`: merges sources, first source wins a name clash
  (pass user, org, built-in), caches, `bundle()` for mounting, `reload()`.
- Progressive disclosure: `render_skill_index` puts only `name +
  description` into the static `<skills>` instructions block within a token
  budget; the whole bundle is mounted read-only at `/skills/<name>/` when a
  container binds; the model reads a `SKILL.md` with the ordinary resource
  tool. No load-skill tool exists: a tool would duplicate reading a file and
  make skills a second concept beside resources.

### How to add a new skill
1. Create `skills/builtin/<name>/SKILL.md` (or a folder in any source):
   frontmatter `name: <name>` (kebab-case, equal to the folder),
   `description:` (at most 1024 characters) saying what it does, *when* to use
   it and, when a neighbour is confusable, when not (it drives selection), and
   for a file format `metadata: {file_extensions: ".xlsx, .xlsm", verify:
   scripts/verify.py}`.
2. Keep the body short: cheap inspection, libraries, the work-on-a-copy rule,
   a quality checklist, a verification recipe; put long material in
   `references/` (linked directly from `SKILL.md`, one level deep), data in
   `assets/`, and mechanical checks in `scripts/` (Python 3.12 + the sandbox
   libraries, meaningful exit codes, short output).
3. A `verify` script takes the file path, exits 0 when the file is fine and
   prints the problem otherwise; the present check runs it automatically.
4. Run `tests/bomesh/agent/test_skills.py` (every built-in skill must validate
   and its scripts compile).

### How to add a new SkillSource
Implement the `SkillSource` protocol (`name`, `list() -> list[SkillMeta]`,
`materialize(name) -> Path`), e.g. a database- or organization-backed source
that writes a skill to a cache directory on `materialize` and validates it with
`parse_skill`. Build the registry per request with the sources in precedence
order — `SkillRegistry([user_source, org_source, builtin_source])` — where
`runtime.py` builds it today. The loop, the index and the mount use only the
registry, so nothing else changes.
