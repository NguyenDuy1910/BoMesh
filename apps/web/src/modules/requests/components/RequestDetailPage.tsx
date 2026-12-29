"use client";

import { Button, Checkbox, Description, Dropdown, FieldError, Label, TextArea, TextField } from "@heroui/react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState, type ReactNode } from "react";

import { PageChrome } from "@/components/shell/page-chrome";
import { confirm, EmptyState, ErrorState, ItemIcon, KeyValue, Page, PageHeader, SkeletonRows, SwitchRow, toast, UserAvatar } from "@/components/ui";
import {
  ArrowRightIcon,
  AskIcon,
  BookIcon,
  BotIcon,
  CheckCircleIcon,
  CheckIcon,
  ClipboardIcon,
  ClockIcon,
  EyeIcon,
  LockIcon,
  MoreIcon,
  SendIcon,
  UndoIcon,
  UsersIcon,
  XCircleIcon,
  XIcon,
} from "@/components/ui/icons";
import { requestsText } from "@/i18n/messages/requests";
import { ApiError, errorMessage, resourceId } from "@/lib/api/client";
import { fmtDateTime, plural, rel, relInline } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useWorkspace } from "@/lib/workspace";
import { KnowledgeModal } from "@/modules/knowledge/components/KnowledgeModal";
import { useItem, useItemPermissions, useMember, useMemberNames } from "@/modules/knowledge/queries";
import { literal } from "@/modules/people/model";
import { SpaceMark, useSpace } from "@/modules/spaces";
import { useSpaceStaff } from "@/modules/spaces/queries";

import {
  OPEN_FILTER,
  clip,
  fieldText,
  fmtDay,
  isActive,
  isOpen,
  isQuestion,
  requestStatus,
  requestTitle,
  roleLabel,
  sentCheckLines,
  shortId,
  STAFF_ROLES,
  teamWord,
  type Request,
  type RequestMessage,
  type RequestStatus,
  type RequestType,
  type Space,
} from "../model";
import { useDecider, useRequest, useRequestAction, useRequestCount, useRequestMessages, useRequestType, type DeciderPermission, type RequestAction } from "../queries";
import { AskSpaceDialog } from "./AskSpaceDialog";
import { ButtonLink, RqCard } from "./parts";
import { RequestStatusChip, SlaText, StepChip } from "./RequestStatus";
import { RuleChecks } from "./RuleChecks";

/** /requests/:id — resolve one request (preview `P.requestItem`). */
export function RequestDetailPage({ requestId }: { requestId: string }) {
  const msg = useMessages();
  const tx = useMessages(requestsText);
  const request = useRequest(requestId);
  if (request.isError && !request.data) {
    const e = request.error;
    if (e instanceof ApiError && (e.isNotFound || e.status === 403)) {
      const denied = e.status === 403;
      return (
        <Page>
          <PageChrome crumbs={[{ label: msg.nav.requests, href: "/requests" }, { label: denied ? shortIdOf(requestId) : tx.detail.notFound }]} />
          <EmptyState
            icon={denied ? LockIcon : ClipboardIcon}
            boxed
            title={denied ? tx.detail.deniedTitle : tx.detail.goneTitle}
            description={denied ? tx.detail.deniedDesc : tx.detail.goneDesc}
            actions={
              <ButtonLink href="/requests" variant="primary">
                {tx.detail.goToRequests}
              </ButtonLink>
            }
          />
        </Page>
      );
    }
    return (
      <Page>
        <PageChrome crumbs={[{ label: msg.nav.requests, href: "/requests" }, { label: shortIdOf(requestId) }]} />
        <ErrorState error={e} onRetry={() => void request.refetch()} />
      </Page>
    );
  }
  if (!request.data)
    return (
      <Page>
        <PageChrome crumbs={[{ label: msg.nav.requests, href: "/requests" }, { label: shortIdOf(requestId) }]} />
        <SkeletonRows rows={6} />
      </Page>
    );
  return <RequestView request={request.data} />;
}

const shortIdOf = (id: string) => id.slice(0, 8).toUpperCase();

type People = Map<string, { name: string; roles: string[] }>;

function RequestView({ request: r }: { request: Request }) {
  const msg = useMessages();
  const tx = useMessages(requestsText);
  const { member } = useWorkspace();
  const spaceId = resourceId(r.space);
  const type = useRequestType(r.requestType).data ?? null;
  const sp = useSpace(spaceId).data ?? null;
  const decider = useDecider(r.space);
  const messages = useRequestMessages(resourceId(r.name));
  // The space's staff (the assign picker, staff badges in the thread) and, in one batch, everyone else the page names.
  const spaceStaff = useSpaceStaff(spaceId, !!spaceId);
  const named = useMemberNames([...(messages.data ?? []).map((m) => m.author), r.assignee]);
  const requester = useMember(r.requester).data;
  const isReq = !!member && r.requester === member.name;
  const staff = decider.can("requests.get");
  const action = useRequestAction(resourceId(r.name));
  const [asking, setAsking] = useState(false);

  const people: People = new Map([...named].map(([name, displayName]) => [name, { name: displayName, roles: [] as string[] }]));
  for (const m of spaceStaff.data?.members ?? []) if (m.member) people.set(m.member, { name: m.displayName ?? "", roles: m.roles ?? [] });
  const requesterName = requester?.displayName || people.get(r.requester ?? "")?.name || tx.someone;
  const nameOf = (who: string | undefined) => (who === r.requester ? requesterName : (people.get(who ?? "")?.name ?? (member && who === member.name ? (member.displayName ?? tx.you) : tx.someone)));
  const title = requestTitle(r, type);

  const withdraw = async () => {
    const ok = await confirm({
      title: tx.detail.withdrawTitle,
      description: tx.detail.withdrawDesc({ space: sp?.displayName || tx.officeFallback }),
      confirmLabel: tx.detail.withdrawConfirm,
      tone: "danger",
    });
    if (!ok) return;
    action.mutate({ type: "withdraw" }, { onSuccess: () => toast(tx.detail.withdrawn), onError: (e) => toast(errorMessage(e), { tone: "danger" }) });
  };

  // Where it was sent and when it's due sit under the title; the request ID is in the trail.
  const sub: ReactNode[] = [
    isQuestion(r) ? tx.question : null,
    sp?.displayName ? <span translate="no">{sp.displayName}</span> : null,
    isOpen(r) && r.dueTime ? staff && !isReq ? <SlaText request={r} /> : tx.detail.expectedBy({ date: fmtDay(r.dueTime) }) : null,
  ].filter(Boolean);

  return (
    <Page className="rq-page rq-page--item">
      <PageHeader
        title={title}
        heading={<span translate={isQuestion(r) || r.title ? "no" : undefined}>{title}</span>}
        lead={sp ? <SpaceMark space={sp} size={40} /> : <ItemIcon icon={isQuestion(r) ? AskIcon : ClipboardIcon} />}
        chips={<RequestStatusChip request={r} mine={isReq} space={sp} />}
        meta={
          sub.length ? (
            <span className="rq-sub">
              {sub.map((x, i) => (
                <Fragment key={i}>
                  {i ? <span aria-hidden>·</span> : null}
                  {x}
                </Fragment>
              ))}
            </span>
          ) : undefined
        }
        // Withdrawing is rare and ends the request: it lives in ⋯.
        actions={
          isReq && isActive(r) ? (
            <Dropdown>
              <Dropdown.Trigger aria-label={tx.detail.more} className="button button--ghost button--icon-only button--muted">
                <MoreIcon className="i" aria-hidden />
              </Dropdown.Trigger>
              <Dropdown.Popover placement="bottom end">
                <Dropdown.Menu aria-label={tx.detail.more} onAction={(key) => key === "withdraw" && void withdraw()}>
                  <Dropdown.Item id="withdraw" textValue={tx.detail.withdraw} variant="danger">
                    <UndoIcon className="i" aria-hidden />
                    <Label>{tx.detail.withdraw}</Label>
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          ) : undefined
        }
        crumbs={[{ label: msg.nav.requests, href: staff && !isReq ? "/requests?tab=queue" : "/requests" }, { label: shortId(r) }]}
      />
      <div className="rq-detail">
        <div className="rq-main">
          <Thread request={r} type={type} space={sp} messages={messages.data ?? []} isPending={messages.isPending} isError={messages.isError} onRetry={() => void messages.refetch()} nameOf={nameOf} people={people} />
          <Composer request={r} space={sp} isReq={isReq} staff={staff} can={decider.can} requesterName={requesterName} assigneeName={r.assignee ? nameOf(r.assignee) : undefined} onAsk={() => setAsking(true)} />
        </div>
        <aside className="rq-side" aria-label={tx.detail.side}>
          <SideCards request={r} isReq={isReq} staff={staff} canAssign={decider.can("requests.update")} requesterName={requesterName} requesterEmail={requester?.email} people={people} nameOf={nameOf} />
        </aside>
      </div>
      {sp ? <AskSpaceDialog space={sp} isOpen={asking} onClose={() => setAsking(false)} /> : null}
    </Page>
  );
}

/* ═══════════════ Thread ═══════════════ */

interface Entry {
  key: string;
  at: string;
  node: ReactNode;
}

/** The step a staff message took, inferred from the request's state and times (messages carry no status). */
function stepOf(r: Request, m: RequestMessage, lastStaff: RequestMessage | undefined): RequestStatus | null {
  if (m.author === r.requester) return null;
  const st = requestStatus(r);
  if (st === "needs_info" && m === lastStaff) return "needs_info";
  if ((r.state === "APPROVED" || r.state === "DENIED" || r.state === "ANSWERED") && r.closeTime && m.createTime && Math.abs(Date.parse(m.createTime) - Date.parse(r.closeTime)) < 5000) return st;
  return null;
}

function Thread({
  request: r,
  type: t,
  space: sp,
  messages,
  isPending,
  isError,
  onRetry,
  nameOf,
  people,
}: {
  request: Request;
  type: RequestType | null;
  space: Space | null;
  messages: RequestMessage[];
  isPending: boolean;
  isError: boolean;
  onRetry: () => void;
  nameOf: (who: string | undefined) => string;
  people: People;
}) {
  const tx = useMessages(requestsText);
  const { member } = useWorkspace();
  const you = (who: string | undefined) => (who && who === member?.name ? tx.you : nameOf(who));
  const lastStaff = [...messages].reverse().find((m) => m.author !== r.requester);
  // What was asked sits right under "submitted": staff read it before they decide, requesters see what they sent.
  const answers = isQuestion(r) ? [] : (t?.fields ?? []).map((f) => [f.displayName || f.key, fieldText(f, (r.fields ?? {})[f.key])] as const);
  const entries: Entry[] = [];
  entries.push({
    key: "submitted",
    at: r.createTime ?? "",
    node: (
      <>
        <Event icon={SendIcon} who={you(r.requester)} text={isQuestion(r) ? tx.thread.askedTeam({ team: teamWord(sp) }) : tx.thread.submittedThis} at={r.createTime} />
        {answers.length ? (
          <dl className="rq-answers rq-answers--thread">
            {answers.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd translate="no">{v === "—" ? <span className="muted">—</span> : v}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        {r.assistantContext?.answer ? (
          <div className="rq-ai rq-ai--thread">
            <BotIcon className="i i-sm" aria-hidden />
            <div className="grow">
              <div className="rq-ai__label">{tx.thread.assistantFound}</div>
              <p translate="no">{clip(r.assistantContext.answer, 280)}</p>
            </div>
          </div>
        ) : null}
      </>
    ),
  });
  for (const m of messages) {
    const staffMsg = m.author !== r.requester;
    const step = stepOf(r, m, lastStaff);
    const role = m.internal ? tx.thread.internalNote : staffMsg ? roleLabel(people.get(m.author ?? "")?.roles) : "";
    const faq = step === "completed" && r.faqItem;
    entries.push({
      key: m.name ?? m.createTime ?? "",
      at: m.createTime ?? "",
      node: (
        <article className={staffMsg ? "rq-msg rq-msg--staff" : "rq-msg"}>
          <UserAvatar name={nameOf(m.author)} size="sm" />
          <div className="rq-msg__body">
            <header className="rq-msg__head">
              <span className="medium" translate="no">
                {you(m.author)}
              </span>
              {role ? <span className="rq-msg__role">{role}</span> : null}
              <time className="rq-time" title={fmtDateTime(m.createTime)} dateTime={m.createTime}>
                {rel(m.createTime)}
              </time>
            </header>
            {step ? (
              <div className="rq-msg__status">
                <ArrowRightIcon className="i i-sm" aria-hidden />
                <StepChip request={r} status={step} />
              </div>
            ) : null}
            {m.text ? (
              <div className="rq-msg__text" translate="no" style={{ whiteSpace: "pre-line" }}>
                {m.text}
              </div>
            ) : null}
            {faq ? <FaqLink item={r.faqItem ?? ""} answer={m.text} course={sp?.spaceType === "course"} /> : null}
          </div>
        </article>
      ),
    });
  }
  // Closing steps without a message of their own.
  const st = requestStatus(r);
  const decidedByMessage = messages.some((m) => stepOf(r, m, lastStaff) === st);
  if (r.closeTime && !decidedByMessage && (st === "withdrawn" || st === "completed" || st === "approved" || st === "declined")) {
    const text =
      st === "withdrawn"
        ? tx.thread.withdrewThis
        : st === "completed"
          ? isQuestion(r)
            ? tx.thread.questionAnswered
            : tx.thread.markedCompleted
          : st === "approved"
            ? tx.thread.approved
            : tx.thread.declined;
    entries.push({
      key: "closed",
      at: r.closeTime,
      node: <Event icon={st === "withdrawn" ? UndoIcon : ClockIcon} who={st === "withdrawn" ? you(r.requester) : ""} text={text} at={r.closeTime} />,
    });
    if (st === "completed" && r.faqItem) entries.push({ key: "faq", at: r.closeTime, node: <FaqLink item={r.faqItem} course={sp?.spaceType === "course"} /> });
  }
  entries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return (
    <section className="card rq-thread" aria-label={tx.thread.label}>
      {entries.map((e) => (
        <Fragment key={e.key}>{e.node}</Fragment>
      ))}
      {isPending ? <SkeletonRows rows={2} /> : null}
      {isError ? <ErrorState error={undefined} onRetry={onRetry} boxed={false} /> : null}
    </section>
  );
}

function Event({ icon: Icon, who, text, at }: { icon: typeof SendIcon; who: string; text: string; at?: string }) {
  return (
    <div className="rq-event">
      <span className="rq-event__icon">
        <Icon className="i i-sm" aria-hidden />
      </span>
      <span className="grow">
        {who ? (
          <>
            <span className="medium fg" translate="no">
              {who}
            </span>{" "}
          </>
        ) : null}
        {text}
      </span>
      <time className="rq-time" title={fmtDateTime(at)} dateTime={at}>
        {rel(at)}
      </time>
    </div>
  );
}

const faqHref = (item: string, answer?: string) => `/doc/${resourceId(item)}${answer ? `?q=${encodeURIComponent(clip(answer, 120))}&page=1` : ""}`;

function FaqLink({ item, answer, course }: { item: string; answer?: string; course: boolean }) {
  const tx = useMessages(requestsText);
  const doc = useItem(item);
  if (doc.isError || doc.data?.state === "DELETED") return null;
  return (
    <NextLink className="rq-faq-link" href={faqHref(item, answer)} title={doc.data?.displayName}>
      <BookIcon className="i i-sm" aria-hidden />
      <span className="truncate">{course ? tx.thread.faqAddedCourse : tx.thread.faqAdded}</span>
    </NextLink>
  );
}

/* ═══════════════ Composer ═══════════════ */

/**
 * Requesters: one Send. Staff: one Send for the note (it can ask the requester for information, which pauses
 * the SLA), then the decision (preview `composer`).
 */
function Composer({
  request: r,
  space: sp,
  isReq,
  staff,
  can,
  requesterName,
  assigneeName,
  onAsk,
}: {
  request: Request;
  space: Space | null;
  isReq: boolean;
  staff: boolean;
  can: (p: DeciderPermission) => boolean;
  requesterName: string;
  assigneeName?: string;
  onAsk: () => void;
}) {
  const tx = useMessages(requestsText);
  const { member } = useWorkspace();
  const router = useRouter();
  const action = useRequestAction(resourceId(r.name));
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const [faq, setFaq] = useState(true);
  const [ask, setAsk] = useState(false);
  const [declining, setDeclining] = useState(false);
  const faqTarget = sp?.collections?.[0];
  const faqCollection = useItem(staff && isQuestion(r) ? faqTarget : undefined);
  const faqPerms = useItemPermissions(faqTarget, { enabled: staff && isQuestion(r) && !!faqTarget });
  const course = sp?.spaceType === "course";

  if (!isOpen(r)) return <ClosedNote request={r} space={sp} isReq={isReq} onAsk={onAsk} />;
  if (!isReq && !staff)
    return (
      <div className="rq-closed">
        <EyeIcon className="i i-sm" aria-hidden />
        <span>{tx.composer.readOnly({ space: sp?.displayName || tx.composer.staffFallback })}</span>
      </div>
    );
  // APPROVED takes no messages (CreateRequestMessage → FAILED_PRECONDITION); staff can only mark it completed.
  if (r.state === "APPROVED")
    return isReq ? (
      <div className="rq-closed">
        <CheckCircleIcon className="i i-sm" aria-hidden />
        <span className="grow">{tx.composer.approvedNote({ when: relInline(r.closeTime ?? r.updateTime), space: sp?.displayName || tx.officeFallback })}</span>
      </div>
    ) : can("requests.close") ? (
      <div className="card rq-composer">
        <div className="rq-composer__actions">
          <div className="rq-composer__btns">
            <Button variant="primary" onPress={() => void action.mutateAsync({ type: "close" }).then(() => toast(tx.composer.markedCompleted), (e: unknown) => toast(errorMessage(e), { tone: "danger" }))} isPending={action.isPending}>
              <CheckIcon className="i" aria-hidden />
              {tx.composer.markCompleted}
            </Button>
          </div>
        </div>
      </div>
    ) : null;

  const canAssign = !isReq && staff && !r.assignee && can("requests.update");
  /** Staff who act on an unassigned request take it (preview `post`). */
  const run = async (a: RequestAction, success: (updated: Request | null) => void) => {
    try {
      if (canAssign && a.type !== "message") await action.mutateAsync({ type: "assign", assignee: member?.name ?? "" });
      const updated = await action.mutateAsync(a);
      if (canAssign && a.type === "message") await action.mutateAsync({ type: "assign", assignee: member?.name ?? "" });
      setText("");
      setErr("");
      setAsk(false);
      success(updated);
    } catch (e) {
      toast(errorMessage(e), { tone: "danger" });
    }
  };
  const need = (msg: string) => {
    setErr(msg);
    document.getElementById("rq-text")?.focus();
  };
  const body = text.trim();
  const busy = action.isPending;
  const needsInfo = r.state === "NEEDS_INFO";
  const asking = ask && !needsInfo;

  const reply = () => {
    if (!body) return need(tx.composer.writeMessage);
    void run({ type: "message", text: body }, () => toast(isReq ? tx.composer.sentToQueue({ name: assigneeName || tx.officeFallback }) : tx.composer.sentTo({ name: requesterName })));
  };
  const askInfo = () => {
    if (!body) return need(tx.composer.sayWhatYouNeed({ name: requesterName }));
    void run({ type: "sendBack", message: body }, () => toast(tx.composer.askedForInfo({ name: requesterName })));
  };
  const approve = () => void run({ type: "approve", message: body || undefined }, () => toast(tx.composer.approved({ name: requesterName })));
  const kbName = faqCollection.data?.displayName;
  const canFaq = staff && !isReq && isQuestion(r) && !!kbName && faqPerms.can("items.create");
  const answer = () => {
    if (!body) return need(tx.composer.writeAnswer);
    const publish = faq && canFaq ? faqTarget : undefined;
    void run({ type: "answer", answer: body, publishToCollection: publish }, (updated) => {
      const doc = updated?.faqItem;
      if (doc) toast(course ? tx.composer.answerSentFaqCourse : tx.composer.answerSentFaq, { action: { label: tx.composer.openFaq, onPress: () => router.push(faqHref(doc, body)) } });
      else toast(tx.composer.answerSentTo({ name: requesterName }));
    });
  };

  const send = (variant: "primary" | "secondary") => (
    // Staff Send: a plain message, or — with "Ask … for information" ticked — a request for information that pauses the SLA.
    <Button variant={variant} onPress={asking ? askInfo : reply} isPending={busy}>
      <SendIcon className="i" aria-hidden />
      {tx.composer.send}
    </Button>
  );
  let label: string;
  let placeholder: string;
  let decide: ReactNode;
  if (isReq) {
    label = needsInfo ? tx.composer.yourReply : tx.composer.addMessage;
    placeholder = needsInfo ? tx.composer.replyPlaceholder : tx.composer.addDetails({ space: sp?.displayName || tx.team.office });
    // Prominent only when the office is waiting on the requester; otherwise there's nothing to do but wait.
    decide = (
      <Button variant={needsInfo ? "primary" : "secondary"} onPress={reply} isPending={busy}>
        <SendIcon className="i" aria-hidden />
        {needsInfo ? tx.composer.sendReply : tx.composer.send}
      </Button>
    );
  } else if (isQuestion(r)) {
    label = tx.composer.yourAnswer;
    placeholder = asking ? tx.composer.whatYouNeed({ name: requesterName }) : tx.composer.answerPlaceholder({ name: requesterName });
    decide =
      asking || !can("requests.answer") ? (
        send("primary")
      ) : (
        <Button variant="primary" onPress={answer} isPending={busy}>
          <SendIcon className="i" aria-hidden />
          {tx.composer.answer}
        </Button>
      );
  } else if (asking) {
    label = tx.composer.messageTo({ name: requesterName });
    placeholder = tx.composer.whatYouNeed({ name: requesterName });
    decide = send("primary");
  } else {
    label = tx.composer.messageTo({ name: requesterName });
    placeholder = tx.composer.writeTo({ name: requesterName });
    decide = (
      <>
        {send("secondary")}
        {can("requests.deny") ? (
          <Button variant="danger-soft" onPress={() => setDeclining(true)} isDisabled={busy}>
            {tx.composer.decline}
          </Button>
        ) : null}
        {can("requests.approve") ? (
          <Button variant="primary" onPress={approve} isPending={busy}>
            <CheckIcon className="i" aria-hidden />
            {tx.composer.approve}
          </Button>
        ) : null}
      </>
    );
  }

  return (
    <div className="card rq-composer">
      <TextField className="field" value={text} onChange={(v) => (setText(v), err && setErr(""))} isInvalid={!!err}>
        <Label>{label}</Label>
        <TextArea id="rq-text" rows={3} placeholder={placeholder} translate="no" />
        <FieldError>{err}</FieldError>
      </TextField>
      {canFaq && !asking ? (
        <SwitchRow
          title={course ? tx.composer.faqCourse : tx.composer.faq}
          description={tx.composer.faqDesc({ collection: kbName ?? "" })}
          isSelected={faq}
          onChange={setFaq}
        />
      ) : null}
      {!isReq && !needsInfo && can("requests.sendBack") ? (
        <div className="rq-composer__ask">
          <Checkbox
            isSelected={ask}
            onChange={(on) => {
              setAsk(on);
              setErr("");
              requestAnimationFrame(() => document.getElementById("rq-text")?.focus());
            }}
          >
            <Checkbox.Content className="checkbox__label">
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              <span>
                {tx.composer.askForInfo({ name: requesterName })} <span className="muted">{tx.composer.pausesSla}</span>
              </span>
            </Checkbox.Content>
          </Checkbox>
        </div>
      ) : null}
      <div className="rq-composer__actions">
        <div className="rq-composer__btns">{decide}</div>
      </div>
      <DeclineDialog
        isOpen={declining}
        requester={requesterName}
        initial={body}
        onClose={() => setDeclining(false)}
        onDecline={(reason) =>
          void run({ type: "deny", message: reason }, () => {
            setDeclining(false);
            toast(tx.composer.declined({ name: requesterName }));
          })
        }
        isPending={busy}
      />
    </div>
  );
}

function DeclineDialog({ isOpen, ...props }: { isOpen: boolean; requester: string; initial: string; onClose: () => void; onDecline: (reason: string) => void; isPending: boolean }) {
  return isOpen ? <DeclineForm {...props} /> : null;
}

function DeclineForm({ requester, initial, onClose, onDecline, isPending }: { requester: string; initial: string; onClose: () => void; onDecline: (reason: string) => void; isPending: boolean }) {
  const tx = useMessages(requestsText);
  const [text, setText] = useState(initial);
  const [err, setErr] = useState("");
  const submit = () => {
    const reason = text.trim();
    if (!reason) return setErr(tx.decline.empty);
    onDecline(reason);
  };
  return (
    <KnowledgeModal
      isOpen
      onClose={onClose}
      guard={isPending}
      size="md"
      icon={XCircleIcon}
      tone="danger"
      title={tx.decline.title}
      description={tx.decline.desc({ name: requester })}
      footer={
        <>
          <Button variant="ghost" onPress={onClose} isDisabled={isPending}>
            {tx.cancel}
          </Button>
          <Button variant="danger" onPress={submit} isPending={isPending}>
            <XCircleIcon className="i" aria-hidden />
            {tx.decline.confirm}
          </Button>
        </>
      }
    >
      <TextField className="field" value={text} onChange={(v) => (setText(v), err && setErr(""))} isRequired isInvalid={!!err}>
        <Label>{tx.decline.reason}</Label>
        <TextArea rows={4} placeholder={tx.decline.placeholder} autoFocus translate="no" />
        {err ? <FieldError>{err}</FieldError> : <Description>{tx.decline.hint}</Description>}
      </TextField>
    </KnowledgeModal>
  );
}

function ClosedNote({ request: r, space: sp, isReq, onAsk }: { request: Request; space: Space | null; isReq: boolean; onAsk: () => void }) {
  const tx = useMessages(requestsText);
  const st = requestStatus(r);
  // Whole sentences per outcome, so each translates as one string.
  const when = relInline(r.closeTime ?? r.updateTime);
  const said =
    st === "completed"
      ? isQuestion(r)
        ? tx.closedNote.answered({ when })
        : tx.closedNote.completed({ when })
      : st === "declined"
        ? tx.closedNote.declined({ when })
        : st === "withdrawn"
          ? tx.closedNote.withdrawn({ when })
          : tx.closedNote.closed({ when });
  const Icon = st === "declined" ? XCircleIcon : st === "withdrawn" ? UndoIcon : CheckCircleIcon;
  const action = !isReq ? null : isQuestion(r) && st === "completed" ? (
    sp ? (
      <Button size="sm" variant="secondary" onPress={onAsk}>
        <AskIcon className="i" aria-hidden />
        {tx.closedNote.askFollowUp}
      </Button>
    ) : null
  ) : st !== "completed" && r.requestType ? (
    <ButtonLink size="sm" href={`/requests/new?space=${resourceId(r.space)}&type=${resourceId(r.requestType)}`}>
      {tx.closedNote.sendNew}
    </ButtonLink>
  ) : null;
  return (
    <div className="rq-closed">
      <Icon className="i i-sm" aria-hidden />
      <span className="grow">{said}</span>
      {action}
    </div>
  );
}

/* ═══════════════ Side cards ═══════════════ */

function SideCards({
  request: r,
  isReq,
  staff,
  canAssign,
  requesterName,
  requesterEmail,
  people,
  nameOf,
}: {
  request: Request;
  isReq: boolean;
  staff: boolean;
  canAssign: boolean;
  requesterName: string;
  requesterEmail?: string;
  people: People;
  nameOf: (who: string | undefined) => string;
}) {
  const tx = useMessages(requestsText);
  const { member } = useWorkspace();
  // The requester's open requests (one count); this one is among them while it is open.
  const open = useRequestCount(`requester = ${literal(r.requester ?? "")} AND ${OPEN_FILTER}`, { enabled: staff && !isReq && !!r.requester });
  const action = useRequestAction(resourceId(r.name));
  const staffPeople = [...people.entries()]
    .filter(([, p]) => p.roles.some((x) => STAFF_ROLES.includes(x)))
    .sort(([a], [b]) => Number(b === member?.name) - Number(a === member?.name));

  const assign = (assignee: string | null) => {
    if (assignee === (r.assignee ?? null)) return;
    const before = r.assignee ?? null;
    action.mutate(
      { type: "assign", assignee },
      {
        onSuccess: () =>
          toast(assignee && assignee === member?.name ? tx.side.assignedToYou : assignee ? tx.side.assignedTo({ name: nameOf(assignee) }) : tx.side.unassigned, {
            undo: () => action.mutate({ type: "assign", assignee: before }),
          }),
        onError: (e) => toast(errorMessage(e), { tone: "danger" }),
      },
    );
  };

  const assigneeNode = r.assignee ? (
    <span className="row gap-6" style={{ minWidth: 0 }}>
      <UserAvatar name={nameOf(r.assignee)} size="xs" />
      <span className="truncate" translate="no">
        {r.assignee && r.assignee === member?.name ? tx.you : nameOf(r.assignee)}
      </span>
    </span>
  ) : (
    <span className="muted">{tx.side.notAssigned}</span>
  );
  const assignCtl =
    staff && canAssign && isOpen(r) ? (
      <span className="row gap-4 none">
        {r.assignee !== member?.name ? (
          <Button variant="tertiary" size="sm" onPress={() => assign(member?.name ?? "")} isDisabled={action.isPending}>
            {tx.assignToMe}
          </Button>
        ) : null}
        <Dropdown>
          <Dropdown.Trigger aria-label={tx.side.assignOther} className="button button--ghost button--sm button--icon-only button--muted">
            <UsersIcon className="i" aria-hidden />
          </Dropdown.Trigger>
          <Dropdown.Popover placement="bottom end">
            <Dropdown.Menu aria-label={tx.side.assignTo} selectionMode="single" selectedKeys={r.assignee ? [r.assignee] : []} onAction={(key) => assign(key === "__none__" ? null : String(key))}>
              <Dropdown.Section>
                <Dropdown.Item id="__label__" isDisabled textValue={tx.side.assignTo}>
                  <Label className="t-xs muted">{tx.side.assignTo}</Label>
                </Dropdown.Item>
                {staffPeople.map(([name, p]) => (
                  <Dropdown.Item key={name} id={name} textValue={p.name}>
                    <Label translate="no">{p.name + (name === member?.name ? tx.side.youSuffix : "")}</Label>
                    <Description>{roleLabel(p.roles)}</Description>
                    <Dropdown.ItemIndicator />
                  </Dropdown.Item>
                ))}
              </Dropdown.Section>
              {r.assignee ? (
                <Dropdown.Section>
                  <Dropdown.Item id="__none__" textValue={tx.side.unassign}>
                    <XIcon className="i" aria-hidden />
                    <Label>{tx.side.unassign}</Label>
                  </Dropdown.Item>
                </Dropdown.Section>
              ) : null}
            </Dropdown.Menu>
          </Dropdown.Popover>
        </Dropdown>
      </span>
    ) : null;

  const others = Math.max(0, (open.data ?? 0) - (isOpen(r) ? 1 : 0));
  const checks = sentCheckLines(r);

  return (
    <>
      <RqCard className="rq-side-card" title={tx.details}>
        <KeyValue
          pairs={[
            [tx.submitted, fmtDateTime(r.createTime)],
            [
              tx.assignee,
              <span className="rq-assignee">
                {assigneeNode}
                {assignCtl}
              </span>,
            ],
          ]}
        />
      </RqCard>
      {staff && !isReq ? (
        <RqCard className="rq-side-card" title={tx.requester}>
          <div className="rq-person">
            <UserAvatar name={requesterName} size="lg" />
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="medium truncate" translate="no">
                {requesterName}
              </div>
              <div className="t-sm muted truncate">{requesterEmail ?? ""}</div>
            </div>
          </div>
          {others ? <KeyValue pairs={[[tx.side.otherOpen, plural(others, "request")]]} /> : null}
        </RqCard>
      ) : null}
      {checks.length ? (
        <RqCard className="rq-side-card" title={tx.side.checkedBefore} description={tx.side.checkedAt({ time: fmtDateTime(r.createTime) })}>
          <RuleChecks lines={checks} />
        </RqCard>
      ) : null}
    </>
  );
}
