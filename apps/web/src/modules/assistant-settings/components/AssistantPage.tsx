"use client";

import { Button, Description, FieldError, Header, Input, Label, ListBox, Select, Skeleton, TextArea, TextField } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";

import { AdminHeader } from "@/components/admin";
import { ChoiceGroup, Disclosure, ErrorState, IconButton, Page, SaveBar, SkeletonCards, StatusChip, SwitchRow, toast } from "@/components/ui";
import { ArrowDownIcon, ArrowUpIcon, EyeIcon, FileTextIcon, PaperclipIcon, PlusIcon, SlidersIcon, TrashIcon } from "@/components/ui/icons";
import { chatText } from "@/i18n/messages/chat";
import { assistantSettingsText } from "@/i18n/messages/assistant-settings";
import { errorMessage } from "@/lib/api/client";
import { fmtNum, plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { patchWorkspaceContext, useWorkspace } from "@/lib/workspace";
import { chatKeys, getAssistant } from "@/modules/chat/api";
import { SideDrawer } from "@/modules/people/components/SideDrawer";
import { useRolesQuery } from "@/modules/people/queries";

import { updateAssistant } from "../api";
import {
  ANSWER_LENGTHS,
  MAX_INSTRUCTIONS,
  MAX_STARTERS,
  MAX_WELCOME,
  draftErrors,
  draftKey,
  moveStarter,
  rolesOf,
  starterKey,
  startersFor,
  toDraft,
  toPatch,
  type AssistantDraft,
  type AssistantLike,
  type Starter,
} from "../model";

function Card({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <div className="card">
      <div className="card__header">
        <div className="grow">
          <h3 className="card__title">{title}</h3>
          {description ? <p className="card__description">{description}</p> : null}
        </div>
      </div>
      {children}
    </div>
  );
}

const Counter = ({ n, max }: { n: number; max: number }) => <span className={n > max ? "counter asst-over" : "counter"}>{`${fmtNum(n)}/${fmtNum(max)}`}</span>;

/** Select key for the Everyone list (its audience is ""). */
const EVERYONE = "everyone";

/**
 * Assistant (preview `P.assistant`): a local draft with a live preview; Publish writes the workspace assistant.
 * Below 1024 px the preview sits behind the header's Preview button (a drawer).
 */
export function AssistantPage() {
  const m = useMessages();
  const t = useMessages(assistantSettingsText);
  const { id: ws } = useWorkspace();
  const query = useQuery({ queryKey: chatKeys.assistant(ws), queryFn: () => getAssistant(ws) });
  const [previewing, setPreviewing] = useState(false);
  return (
    <Page width="admin">
      <AdminHeader
        title={m.nav.assistant}
        actions={
          query.data ? (
            <Button variant="secondary" className="asst-prev-open" onPress={() => setPreviewing(true)}>
              <EyeIcon className="i" aria-hidden />
              {t.page.preview}
            </Button>
          ) : null
        }
      />
      {query.data ? (
        <AssistantEditor key={query.data.etag} published={query.data as AssistantLike} previewing={previewing} onPreviewClose={() => setPreviewing(false)} />
      ) : query.isError ? (
        <ErrorState error={query.error} title={t.page.loadFailed} onRetry={() => void query.refetch()} />
      ) : (
        <div className="asst-layout">
          <div className="stack gap-16">
            <SkeletonCards cards={2} columns="cols-auto" />
          </div>
          <div className="card">
            <Skeleton style={{ height: 280 }} />
          </div>
        </div>
      )}
    </Page>
  );
}

function AssistantEditor({ published, previewing, onPreviewClose }: { published: AssistantLike; previewing: boolean; onPreviewClose: () => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const { id: ws } = useWorkspace();
  const greeting = useMessages(chatText).home.ask;
  const t = useMessages(assistantSettingsText);
  const workspaceRoles = useRolesQuery();
  const [draft, setDraft] = useState<AssistantDraft>(() => toDraft(published));
  const [tried, setTried] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [audience, setAudience] = useState("");
  const own = Boolean(audience && draft.starters[audience]);
  const list = startersFor(draft, audience);
  const listKey = own ? audience : "";
  const errs = draftErrors(draft);
  const show = (k: string) => (errs[k] && (tried || touched[k] || k === "instructions") ? errs[k] : "");
  const nErr = Object.keys(errs).length;
  const dirty = draftKey(draft) !== draftKey(toDraft(published));
  const roles = workspaceRoles.data ?? [];
  const roleName = (name: string) => roles.find((r) => r.name === name)?.label ?? t.memberRole;
  const ownCount = rolesOf(draft)?.length ?? 0;
  const touch = (k: string) => setTouched((t) => (t[k] ? t : { ...t, [k]: true }));
  const setList = (next: Starter[]) => setDraft((d) => ({ ...d, starters: { ...d.starters, [listKey]: next } }));

  async function publish() {
    if (busy) return;
    if (nErr) {
      setTried(true);
      // Show the list with the problem when the one on screen is fine.
      const bad = rolesOf(draft)?.find((r) => Object.keys(errs).some((k) => k.startsWith(`${r}-st`)));
      if (bad && !Object.keys(errs).some((k) => k.startsWith(`${listKey ? `${listKey}-` : ""}st`))) setAudience(bad);
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.asst-form [aria-invalid="true"]')?.focus());
      return;
    }
    setBusy(true);
    try {
      const { body, updateMask } = toPatch(draft, published);
      const saved = await updateAssistant(ws, body, updateMask);
      qc.setQueryData(chatKeys.assistant(ws), saved);
      // New chat's heading is drawn from the copy kept with the workspace context: it follows at once.
      patchWorkspaceContext(qc, { assistant: saved });
      toast(t.page.published, { action: { label: t.page.openChat, onPress: () => router.push("/chat") } });
    } catch (error) {
      toast(errorMessage(error), { tone: "danger" });
      setBusy(false);
    }
  }

  const discard = () => {
    setDraft(toDraft(published));
    setTried(false);
    setTouched({});
    setAudience("");
    toast(t.page.discarded, { tone: "accent" });
  };

  const note = !audience
    ? ownCount
      ? t.audience.shownToRest(ownCount)
      : t.audience.shownToAll
    : own
      ? t.audience.shownToRole({ role: roleName(audience) })
      : t.audience.roleSeesAll({ role: roleName(audience) });

  const starters =
    audience && !own ? (
      <div className="asst-aud-empty">
        <Button size="sm" variant="secondary" onPress={() => setDraft((d) => ({ ...d, starters: { ...d.starters, [audience]: (d.starters[""] ?? []).map((s) => ({ ...s })) } }))}>
          <PlusIcon className="i" aria-hidden />
          {t.audience.createOwn({ role: roleName(audience) })}
        </Button>
      </div>
    ) : (
      <>
        {list.length ? (
          <div className="asst-starters">
            {list.map((s, i) => {
              const tk = starterKey(listKey, i, "t");
              const pk = starterKey(listKey, i, "p");
              const edit = (patch: Partial<Starter>, key: string) => {
                setList(list.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                touch(key);
              };
              return (
                <div key={i} className="asst-starter" role="group" aria-label={t.starters.starter(i + 1)}>
                  <div className="asst-starter__fields">
                    <TextField value={s.title} onChange={(title) => edit({ title }, tk)} isInvalid={Boolean(show(tk))} maxLength={40}>
                      <Label>{t.starters.title}</Label>
                      <Input placeholder={t.starters.titlePlaceholder} translate="no" />
                      <FieldError>{show(tk)}</FieldError>
                    </TextField>
                    <TextField value={s.prompt} onChange={(prompt) => edit({ prompt }, pk)} isInvalid={Boolean(show(pk))} maxLength={160}>
                      <Label>{t.starters.prompt}</Label>
                      <Input placeholder={t.starters.promptPlaceholder} translate="no" />
                      <FieldError>{show(pk)}</FieldError>
                    </TextField>
                  </div>
                  <div className="asst-starter__actions">
                    <IconButton icon={ArrowUpIcon} tip={t.starters.moveUp} size="sm" isDisabled={i === 0} onPress={() => (setList(moveStarter(list, i, -1)), setTouched({}))} />
                    <IconButton icon={ArrowDownIcon} tip={t.starters.moveDown} size="sm" isDisabled={i === list.length - 1} onPress={() => (setList(moveStarter(list, i, 1)), setTouched({}))} />
                    <IconButton icon={TrashIcon} tip={t.starters.remove} size="sm" onPress={() => (setList(list.filter((_, j) => j !== i)), setTouched({}))} />
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="t-sm muted">{audience ? t.starters.noneForRole({ role: roleName(audience) }) : t.starters.noneForAll}</p>
        )}
        <div className="row between gap-8">
          {list.length < MAX_STARTERS ? (
            <Button
              size="sm"
              variant="secondary"
              onPress={() => {
                setList([...list, { title: "", prompt: "" }]);
                requestAnimationFrame(() => document.querySelectorAll<HTMLInputElement>(".asst-starter input")[list.length * 2]?.focus());
              }}
            >
              <PlusIcon className="i" aria-hidden />
              {t.starters.add}
            </Button>
          ) : (
            <span />
          )}
          <span className="t-xs muted num">
            {list.length}/{MAX_STARTERS}
          </span>
        </div>
      </>
    );

  return (
    <>
      <div className="asst-layout">
        <div className="asst-form">
          <Card title={t.form.instructions}>
            <TextField value={draft.instructions} onChange={(instructions) => setDraft((d) => ({ ...d, instructions }))} isInvalid={Boolean(show("instructions"))} aria-label={t.form.instructions}>
              <TextArea rows={7} />
              {show("instructions") ? (
                <FieldError>{show("instructions")}</FieldError>
              ) : (
                <div className="row between gap-12">
                  <Description>{t.form.instructionsHint}</Description>
                  <Counter n={draft.instructions.length} max={MAX_INSTRUCTIONS} />
                </div>
              )}
            </TextField>
          </Card>
          <Card title={t.form.answerStyle}>
            <div className="asst-style">
              <ChoiceGroup
                label={t.form.answerStyle}
                name="asst-style"
                columns={3}
                value={draft.style}
                onChange={(style) => setDraft((d) => ({ ...d, style }))}
                options={ANSWER_LENGTHS.map((value) => ({ value, title: t.styles[value].title, description: t.styles[value].description }))}
              />
            </div>
          </Card>
          <Card title={t.form.chatHome} description={t.form.chatHomeDescription}>
            <TextField value={draft.welcome} onChange={(v) => (setDraft((d) => ({ ...d, welcome: v })), touch("welcome"))} isInvalid={Boolean(show("welcome"))}>
              <Label>{t.form.welcome}</Label>
              <Input placeholder={greeting} translate="no" />
              {show("welcome") ? (
                <FieldError>{show("welcome")}</FieldError>
              ) : (
                <div className="row end">
                  <Counter n={draft.welcome.length} max={MAX_WELCOME} />
                </div>
              )}
            </TextField>
            <div className="asst-aud-row">
              <span className="label" id="asst-aud-label">
                {t.audience.startersFor}
              </span>
              <Select
                aria-labelledby="asst-aud-label"
                className="asst-aud"
                value={audience || EVERYONE}
                onChange={(key) => key != null && setAudience(key === EVERYONE ? "" : String(key))}
              >
                <Select.Trigger>
                  <Select.Value />
                  <Select.Indicator />
                </Select.Trigger>
                <Select.Popover>
                  <ListBox>
                    <ListBox.Item id={EVERYONE} textValue={t.audience.allMembers}>
                      {t.audience.allMembers}
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                    {roles.length ? (
                      <ListBox.Section>
                        <Header>{t.audience.roles}</Header>
                        {roles.map((r) => {
                          const label = `${r.label}${draft.starters[r.name] ? ` · ${plural(draft.starters[r.name].length, "starter")}` : ""}`;
                          return (
                            <ListBox.Item key={r.name} id={r.name} textValue={label}>
                              {label}
                              <ListBox.ItemIndicator />
                            </ListBox.Item>
                          );
                        })}
                      </ListBox.Section>
                    ) : null}
                  </ListBox>
                </Select.Popover>
              </Select>
              {own ? (
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    setDraft((d) => {
                      const rest = { ...d.starters };
                      delete rest[audience];
                      return { ...d, starters: rest };
                    });
                    setTouched({});
                  }}
                >
                  {t.audience.useAllMembers}
                </button>
              ) : null}
            </div>
            <p className="t-xs muted asst-aud-note">{note}</p>
            {starters}
          </Card>
          <Disclosure icon={SlidersIcon} title={t.capabilities.title} summary={draft.fileWork ? t.capabilities.allOn : t.capabilities.oneOfTwo}>
            <p className="t-sm muted asst-caps__note">{t.capabilities.note}</p>
            <div className="asst-switches">
              <SwitchRow title={t.capabilities.cite} description={t.capabilities.citeDescription} isSelected isDisabled onChange={() => undefined} />
              <SwitchRow
                title={t.capabilities.fileWork}
                description={t.capabilities.fileWorkDescription}
                isSelected={draft.fileWork}
                onChange={(fileWork) => setDraft((d) => ({ ...d, fileWork }))}
              />
            </div>
          </Disclosure>
        </div>
        <aside className="asst-preview" aria-label={t.page.preview}>
          <div className="card asst-prev">
            <PreviewBody draft={draft} list={list} as={audience ? t.preview.asRole({ role: roleName(audience) }) : t.preview.asEveryone} />
          </div>
        </aside>
      </div>
      <SideDrawer
        isOpen={previewing}
        onClose={onPreviewClose}
        title={t.page.preview}
        description={t.preview.description}
        foot={
          <Button variant="primary" onPress={onPreviewClose}>
            {t.preview.backToEditing}
          </Button>
        }
      >
        <div className="asst-prev asst-prev--sheet">
          <PreviewBody draft={draft} list={list} as={audience ? t.preview.asRole({ role: roleName(audience) }) : t.preview.asEveryone} />
        </div>
      </SideDrawer>
      <SaveBar
        isDirty={dirty}
        isSaving={busy}
        onDiscard={discard}
        onSave={() => void publish()}
        saveLabel={t.page.publish}
        message={t.page.unsaved(tried ? nErr : 0)}
      />
    </>
  );
}

/** The live preview (preview `previewBody`): chat home with the welcome and starters, then a sample answer in the chosen style. */
function PreviewBody({ draft, list, as }: { draft: AssistantDraft; list: readonly Starter[]; as: string }) {
  const text = useMessages(assistantSettingsText);
  // A sample answer for the style preview: content in the interface language, so the admin judges the style in it.
  const t = text.sample;
  const greeting = useMessages(chatText).home.ask;
  const welcome = draft.welcome.trim();
  const tiles = list.filter((s) => s.title.trim() || s.prompt.trim());
  const cite = (n: number) => <sup className="asst-cite">{n}</sup>;
  return (
    <>
      <div className="row between gap-8">
        <span className="t-label asst-prev__title">
          <EyeIcon className="i i-sm" aria-hidden />
          {text.preview.live}
        </span>
        <span className="t-xs muted truncate">{as}</span>
      </div>
      <div className="asst-prev__home">
        <div className="asst-prev__welcome" translate={welcome ? "no" : undefined}>
          {welcome || greeting}
        </div>
        <div className="asst-prev__composer">
          <span className="truncate">{text.preview.askAnything}</span>
          <span className="row gap-6">
            {draft.fileWork ? <PaperclipIcon className="i i-sm" aria-hidden /> : null}
            <span className="asst-prev__send">
              <ArrowUpIcon className="i i-sm" aria-hidden />
            </span>
          </span>
        </div>
        {tiles.length ? (
          <div className="asst-prev__tiles">
            {tiles.map((s, i) => (
              <div key={i} className="asst-prev__tile" translate="no">
                <div className="medium truncate">{s.title.trim() || text.preview.untitled}</div>
                <div className="t-xs muted truncate">{s.prompt.trim() || "—"}</div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <hr className="separator" />
      <div className="t-xs muted">{text.preview.sampleAnswer({ style: text.styles[draft.style].title })}</div>
      <div className="asst-prev__chat" translate="no">
        <div className="asst-prev__q">{t.q}</div>
        <div className="asst-prev__a">
          {draft.style === "CONCISE" ? (
            <p>
              {t.short}
              {cite(1)}
            </p>
          ) : (
            <>
              <p>
                {t.lead}
                {cite(1)}
              </p>
              <ul>
                <li>{t.list[0]}</li>
                <li>
                  {t.list[1]}
                  {cite(1)}
                </li>
                <li>{t.list[2]}</li>
              </ul>
              {draft.style === "DETAILED" ? (
                <>
                  <p className="asst-prev__sub">{t.sub}</p>
                  <ol>
                    <li>
                      {t.steps[0]}
                      {cite(2)}
                    </li>
                    <li>{t.steps[1]}</li>
                    <li>{t.steps[2]}</li>
                  </ol>
                  <p>{t.close}</p>
                </>
              ) : null}
            </>
          )}
          <div className="asst-prev__sources">
            <StatusChip label={t.docs[0]} icon={FileTextIcon} size="sm" />
            {draft.style === "DETAILED" ? <StatusChip label={t.docs[1]} icon={FileTextIcon} size="sm" /> : null}
          </div>
        </div>
      </div>
    </>
  );
}
