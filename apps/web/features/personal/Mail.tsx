"use client";

import Link from "../../components/WorkspaceLink";
import { useEffect, useRef, useState } from "react";
import type { MailItem, MailFolder, MailState, Mailbox, PersonalAction, PersonalData } from "@open-gpt-live/protocol";
import { ScreenFrame } from "../../components/ScreenFrame";
import { Button, ButtonLink, Dialog, Input, Textarea, Field, Select } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { useGateway } from "../../lib/gateway";
import { useAppSession } from "../../lib/app-session";
import { Compose } from "./Compose";
import { ConnectGoogle as LocalGoogle } from "../integrations";

import { cachedMail, mergePage, messageKey, restoreMail, saveMail, type Pages } from "./mail-cache";
import { joinStartup } from "./InboxStartup";
import { usePersonal } from "./client";
import { clock, day } from "./dates";
import s from "./personal.module.css";

function ConnectGoogle({ readOnly = false }: { readOnly?: boolean }) {
  if (process.env.NEXT_PUBLIC_ZENITH_WORKER !== "1") return <LocalGoogle />;
  return (
    <form method="post" action="/gateway/api/connect/google/add">
      <p>
        {readOnly
          ? "Gmail is read-only. Allow composing to send mail and save drafts."
          : "Choose your Google account to connect Gmail and Calendar."}
      </p>
      <Button type="submit" variant="primary">{readOnly ? "Reconnect Google" : "Connect Google"}</Button>
    </form>
  );
}

const names = { inbox: "Inbox", sent: "Sent", drafts: "Drafts" };
const ref = ({ id, account, box }: MailItem) => ({ id, account, box });
const date = (ms: number) =>
  !ms
    ? ""
    : ms >= +day(new Date())
      ? clock(ms)
      : new Date(ms).toLocaleDateString([], { day: "numeric", month: "short" });
export function MailPage() {
  const session = useAppSession();
  const cacheKey = useGateway().capabilities?.mailCacheKey ?? "";
  return <Mail cacheKey={cacheKey} key={JSON.stringify([session.currentWorkspaceId, session.user?.id, cacheKey])} />;
}

function Mail({ cacheKey }: { cacheKey: string }) {
  const initial = cachedMail(cacheKey);
  const received = useRef(false);
  const stopping = useRef(false);
  const [sorting, setSorting] = useState(false);
  const { request, connected } = usePersonal();
  const [pages, setPages] = useState<Pages>(initial?.pages ?? {});
  const [state, setState] = useState<MailState>(initial?.state ?? { folders: [], filed: [] });
  const [sources, setSources] = useState<PersonalData["accounts"]>(initial?.sources);
  const { subscribe, settings, capabilities } = useGateway();
  const manualFocus=capabilities?.droidComputer && (
    (capabilities.activityModels?.focus ?? "openrouter")!=="openrouter" ||
    !!capabilities.activityFallbacks?.focus && capabilities.activityFallbacks.focus!=="openrouter"
  );
  function providerFor(key:"focus"|"sort"|"bulk") {
    const id=capabilities?.activityModels?.[key] ?? (settings?.chatProvider==="droid" && capabilities?.droidMail ? "gpt-6-luna" : "openrouter");
    const label=(model:string)=>model==="openrouter" ? "OpenRouter Free" :
      "Factory Droid ("+(capabilities?.droidModels?.find(m=>m.id===model)?.label ?? model)+")";
    const backup=capabilities?.activityFallbacks?.[key];
    return label(id)+(backup ? " or its fallback "+label(backup) : "");
  }
  const [focusSettings, showFocus] = useState(false);
  const [aiAccounts, setAIAccounts] = useState<string[]>(initial?.aiAccounts ?? []);
  const [focusNotice, setFocusNotice] = useState("");
  const [view, setView] = useState("inbox");
  const [writing, setWriting] = useState<{
    sender: NonNullable<PersonalData["accounts"]>[number];
    original?: MailItem;
  }>();
  const [selectedAccount, selectAccount] = useState("");
  const senders = sources?.filter(a => a.canSend) ?? [];
  const sender = senders.find(a => !selectedAccount || a.id === selectedAccount);
  const inAccount = (m: MailItem) => !selectedAccount || m.account === selectedAccount;
  const [receipt, setReceipt] = useState("");
  const [other, setOther] = useState(false);
  const [showFolders, toggle] = useState(false);
  const [edit, setEdit] = useState<MailFolder>();
  const [opened, open] = useState<MailItem>();
  const currentPriority = opened && (pages.inbox?.items.find(m => messageKey(m) === messageKey(opened)) ?? opened).focused;
  const replySender = senders.find(a => a.id === opened?.account);
  const [undo, setUndo] = useState<{ mail: MailItem; folder: string }>();
  const [syncing, setSyncing] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, reload] = useState(0);
  const [filter, setFilter] = useState("");
  const [read, setRead] = useState(new Set<string>());
  const box: Mailbox = view === "sent" || view === "drafts" ? view : "inbox";
  const items = pages[box]?.items ?? [];
  const cursors = pages[box]?.cursors ?? {};
  function setItems(update: (list: MailItem[]) => MailItem[]) {
    setPages(previous => ({
      ...previous, inbox: { ...previous.inbox, items: update(previous.inbox?.items ?? []), cursors: previous.inbox?.cursors ?? {} }
    }));
  }
  useEffect(() => {
    let live = true;
    void restoreMail(cacheKey).then(snapshot => {
      if (!live || !snapshot || received.current) return;
      setPages(snapshot.pages);
      setState(snapshot.state);
      setSources(snapshot.sources);
      setAIAccounts(snapshot.aiAccounts);
    });
    return () => { live = false; };
  }, [cacheKey]);
  useEffect(() => {
    if (sources) saveMail(cacheKey, { pages, sources, state, aiAccounts });
  }, [cacheKey, pages, sources, state, aiAccounts]);
  const folder = state.folders.find((f) => f.id === view);
  const title = folder?.name || names[box];
  const account = (m: MailItem) => sources?.find((c) => c.id === m.account)?.label;
  const locked = !!busy || !connected;
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_ZENITH_WORKER !== "1" || !sources) return;
    const provider = new URLSearchParams(location.search).get("connection");
    if (provider === "google" || provider === "microsoft") {
      history.replaceState(null, "", location.pathname);
      if (sources.length) setReceipt(provider === "google" ? "Google connected." : "Microsoft 365 connected.");
    }
  }, [sources]);

  function applyFocus(data:PersonalData) {
    const updates = new Map((data.focusUpdate??[]).map(item => [item.account + ":" + item.id, item.focused]));
    setItems(list => list.map(item => {
      const focused = updates.get(messageKey(item));
      return item.box === "inbox" && focused !== undefined ? { ...item, focused } : item;
    }));
    setFocusNotice(data.notice || "");
  }
  useEffect(() => subscribe((m) => {
    if (m.type !== "personal.result" || !m.requestId.startsWith("focus:") || !m.data?.focusUpdate) return;
    applyFocus(m.data);
  }), [subscribe]);

  useEffect(() => {
    if (!connected || (!cacheKey && process.env.NEXT_PUBLIC_ZENITH_WORKER === "1")) return;
    let live = true;
    setSyncing(true);
    setError("");

    // Previews are usable while the provider refresh finishes. A later
    // navigation invalidates both responses, without blocking other actions.
    const show = (data: PersonalData) => {
      if (!live) return;
      received.current = true;
      setPages(prev => mergePage(prev, box, data, "refresh"));
      setSources(data.accounts);
      if (box === "inbox") {
        setAIAccounts(data.aiAccounts ?? []);
        setFocusNotice("");
      }
      if (data.state) setState(data.state);
      setNotice(data.notice || "");
    };
    const startup = box === "inbox" && cacheKey ? joinStartup(cacheKey, show) : undefined;
    // Give a cold restore a head start, without depending on IndexedDB availability.
    void Promise.race([restoreMail(cacheKey), new Promise(resolve => setTimeout(resolve, 100))])
      .then(async () => {
        if (startup && await startup.done) return;
        if (!live) return;
        show(await request({ kind: "mail", box, previews: true }, show));
      })
      .catch((e) => {
        if (live) setError(e.message);
      })
      .finally(() => {
        if (live) setSyncing(false);
      });
    return () => {
      live = false;
      startup?.leave();
    };
  }, [cacheKey, connected, request, box, refresh]);

  async function sortAll() {
    if (locked || syncing) return;
    const scope = selectedAccount ? sources?.find(a => a.id === selectedAccount)?.label : "all connected accounts";
    if (!scope || !confirm("Sort Focused and Other across " + scope + ", including older pages and messages outside the filter? " + providerFor("bulk") + " will receive folder criteria, senders, subjects and short previews in batches. Each new batch uses an AI request. " + (providerFor("bulk")!=="OpenRouter Free" ? "Factory may charge for usage. " : "") + "Only Zenith folders change. Keep Mail open.")) return;
    stopping.current = false;
    setSorting(true);
    setBusy("Sorting inbox…");
    setError("");
    setNotice("");
    setUndo(undefined);
    setFilter("");
    const failures = new Set<string>();
    let continuation: string | undefined;
    let moved = 0, suggested = 0;
    const summary = () => moved + " filed · " + suggested + " new suggestions";
    try {
      do {
        const data: PersonalData = await request({ kind: "sortAll", account: selectedAccount || undefined, continuation });
        if (!data.sort || !data.state) throw new Error("Refresh Mail before trying again.");
        for (const name of data.sort.failures) failures.add(name);
        const batch = { ...data, sort: { ...data.sort, failures: [...failures] } };
        setPages(prev => mergePage(prev, "inbox", batch, "sort"));
        setState(data.state);
        moved += data.sort.moved;
        suggested += data.sort.suggested;
        continuation = data.sort.continuation;
        setBusy("Sorting… " + summary());
      } while (continuation && !stopping.current);
      const result = continuation ? "Stopped. " : failures.size ? "Partial sort. " : "Sorted. ";
      setNotice(result + summary() + (failures.size ? ". Couldn’t finish " + [...failures].join(", ") + ". Check Settings and retry." : ""));
    } catch (e) {
      setError("Sort interrupted. " + summary() + ". " + (e as Error).message);
    } finally {
      setSorting(false);
      setBusy("");
    }
  }

  async function run(action: PersonalAction, label: string, done: (data: PersonalData) => void) {
    if (locked) return;
    setBusy(label);
    setError("");
    setNotice("");
    setUndo(undefined);
    try {
      const data = await request(action);
      if (data.state) setState(data.state);
      setNotice(data.notice || "");
      done(data);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  function go(id: string) {
    setView(id);
    setReceipt("");
    setFilter("");
    toggle(false);
    setError("");
    setNotice("");
    setUndo(undefined);
  }
  function file(m: MailItem, target: string, restoring = false) {
    if (target === "auto" && !state.folders.length) {
      setError("Create a folder before sorting your email.");
      setEdit({ id: "", name: "", description: "" });
      return;
    }
    if (target === "auto" && process.env.NEXT_PUBLIC_ZENITH_WORKER === "1" &&
      !confirm("Share the sender, subject and an excerpt of this email with " + providerFor("sort") + " to choose a folder?")) return;
    const previous = state.filed.find((f) => messageKey(f.message) === messageKey(m))?.folder || "inbox";
    void run({ kind: "file", message: ref(m), folder: target }, target === "auto" ? "Sorting…" : "Moving…", () => {
      open(undefined);
      if (!restoring) setUndo({ mail: m, folder: previous });
      if (target === "inbox")
        setItems((list) => (list.some((row) => messageKey(row) === messageKey(m)) ? list : [...list, m]));
    });
  }
  function configure(account: string, enabled: boolean, reset = false) {
    if (reset && !confirm("Clear the priority history for this mailbox and turn off AI focus?")) return;
    void run({kind: "focus", account, enabled, reset}, "Updating priority…", () => {
      setAIAccounts(list => enabled ? [...list, account] : list.filter(id => id !== account));
      showFocus(false);
      reload(n => n + 1);
    });
  }
  const suggestions = new Map(state.suggestions?.map(m => [messageKey(m), m.name]));
  const filed = new Set(state.filed.map((f) => messageKey(f.message)));
  const inbox = items.filter((m) => inAccount(m) && m.box === box && (box !== "inbox" || !filed.has(messageKey(m))));
  const shown = (
    folder
      ? state.filed.filter((f) => f.folder === folder.id && inAccount(f.message)).map((f) => f.message)
      : inbox.filter((m) => box !== "inbox" || m.focused !== other)
  )
    .filter((m) =>
      [m.sender, m.subject, m.preview, m.recipient].join(" ").toLowerCase().includes(filter.trim().toLowerCase())
    )
    .sort((a, b) => b.time - a.time);
  const editor = (f?: MailFolder) => {
    setError("");
    setEdit(f || { id: "", name: "", description: "" });
  };
  const menu = (
    <div className={s.folders}>
      {Object.entries(names).map(([id, label]) => (
        <button key={id} aria-current={id === view} disabled={locked} onClick={() => go(id)}>
          <Icon name={id === "sent" ? "send" : id === "drafts" ? "notes" : "mail"} />
          {label}
        </button>
      ))}
      <div className={s.line}>
        <small>Folders</small>
        <Button iconOnly variant="ghost" aria-label="New folder" onClick={() => editor()} disabled={locked}>
          <Icon name="plus" />
        </Button>
      </div>
      {state.folders.map((f) => (
        <div className={s.folderRow} key={f.id}>
          <button disabled={locked} aria-current={view === f.id} onClick={() => go(f.id)}>
            <Icon name="folder" />
            {f.name}
          </button>
          <Button iconOnly variant="ghost" disabled={locked} aria-label={"Edit " + f.name} onClick={() => editor(f)}>
            <Icon name="pencil" size={15} />
          </Button>
        </div>
      ))}
      {!state.folders.length && (
        <button disabled={locked} onClick={() => editor()}>
          <Icon name="folder" />
          Create folder
        </button>
      )}
      <Link className={s.link} href="/integrations">
        Manage accounts
      </Link>
    </div>
  );
  return (
    <ScreenFrame
      title="Mail"
      actions={
        <>
          <Button
            iconOnly
            aria-label="Refresh mail"
            disabled={locked || syncing}
            onClick={() => {
              setUndo(undefined);
              reload((n) => n + 1);
            }}
          >
            <Icon name="history" />
          </Button>
          <ButtonLink href="/integrations" iconOnly aria-label="Accounts">
            <Icon name="plug" />
          </ButtonLink>
          {sender && (
            <Button disabled={locked} variant="primary" onClick={() => setWriting({ sender })}>
              <Icon name="pencil" size={16} />
              Compose
            </Button>
          )}
        </>
      }
    >
      <div className={s.mail}>
        <aside className={s.desktop}>{menu}</aside>
        <div className={s.column}>
          <div className={s.line}>
            <h2>{title}</h2>
            {process.env.NEXT_PUBLIC_ZENITH_WORKER === "1" && !folder && box === "inbox" && !!sources?.length && (
              <Button size="sm" variant="ghost" onClick={() => showFocus(true)}>
                <Icon name="sparkle" size={16} /> AI focus{aiAccounts.length ? " · On" : ""}
              </Button>
            )}
            <Button className={s.phone} onClick={() => toggle(true)}>
              <Icon name="folder" />
              Folders
            </Button>
          </div>
          {sources && (sources.length > 1 || selectedAccount) && (
            <Select disabled={locked} aria-label="Filter by account" value={selectedAccount} onChange={e => selectAccount(e.target.value)}>
              <option value="">All accounts</option>
              {selectedAccount && !sources.some(a => a.id === selectedAccount) && <option value={selectedAccount}>Account unavailable</option>}
              {sources.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
            </Select>
          )}
          {!folder && box === "inbox" && (
            <div className={s.tabs}>
              {["Focused", "Other"].map((label, i) => (
                <button key={label} aria-pressed={other === !!i} onClick={() => setOther(!!i)}>
                  {label} <small>{inbox.filter((m) => m.focused !== !!i).length}</small>
                </button>
              ))}
            </div>
          )}
          {!!sources?.length && (
            <div className={s.searchRow}>
              <Input
                type="search"
                placeholder="Filter messages"
                aria-label="Filter messages"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              {!folder && box === "inbox" && cacheKey && (sorting ? (
                <Button size="sm" onClick={() => { stopping.current = true; setBusy("Stopping after this batch…"); }}>Stop</Button>
              ) : (
                <Button size="sm" disabled={locked || syncing || (!!selectedAccount && !sources.some(a => a.id === selectedAccount))} onClick={() => void sortAll()}>
                  <Icon name="sparkle" size={16} /> Sort all
                </Button>
              ))}
            </div>
          )}
          {busy || !connected || (syncing && !shown.length && !folder) ? (
            <p className={s.hint} role="status">
              {connected ? busy || "Loading mail…" : "Waiting for connection…"}
            </p>
          ) : null}
          {focusNotice && box === "inbox" && !folder && <small role="status">{focusNotice}</small>}
          {error && !edit && !opened && <p role="alert">{error}</p>}
          {receipt && (
            <div className={s.line} role="status">
              <small>{receipt}</small>
              <Button size="sm" variant="ghost" onClick={() => setReceipt("")}>
                Dismiss
              </Button>
            </div>
          )}
          {sources?.length && !senders.length ? <ConnectGoogle readOnly /> : null}
          {notice && (
            <div className={s.line} role="status">
              <small>{notice}</small>
              {undo && (
                <Button size="sm" disabled={locked} onClick={() => file(undo.mail, undo.folder, true)}>
                  Undo
                </Button>
              )}
            </div>
          )}
          {sources && !sources.length && !busy && !syncing ? (
            <div className={s.empty}>
              <ConnectGoogle />
              {process.env.NEXT_PUBLIC_ZENITH_WORKER === "1" && <ButtonLink href="/settings">Microsoft 365 / Outlook</ButtonLink>}
            </div>
          ) : (
            <>
              {!busy && !syncing && !shown.length && !!sources?.length && (
                <p className={s.quiet}>{filter ? "No matches" : "No messages here"}</p>
              )}
              {!folder && box === "inbox" && !!sources?.length && (
                <small className={s.hint}>
                  Swipe left to share the sender, subject and an excerpt with your AI for sorting in Zenith.
                </small>
              )}
              <div>
                {shown.map((m) => {
                  const suggestion = !folder && box === "inbox" && suggestions.get(messageKey(m));
                  return <div className={s.mailEntry} key={messageKey(m)}>
                    <MailRow
                      mail={m}
                      label={account(m) || ""}
                      disabled={locked}
                      unread={m.unread && !read.has(messageKey(m))}
                      onSort={!folder && box === "inbox" ? () => file(m, "auto") : undefined}
                      onRead={() =>
                        void run({ kind: "read", message: ref(m) }, "Opening…", (data) => {
                          open(data.message);
                          setRead((prev) => new Set(prev).add(messageKey(m)));
                        })
                      }
                    />
                    {suggestion && (
                      <button className={s.suggestion} disabled={locked}
                        onClick={() => editor({ id: "", name: suggestion, description: "" })}>
                        <Icon name="plus" size={14} /> Create folder “{suggestion}”
                      </button>
                    )}
                  </div>;
                })}
              </div>
              {!folder && !syncing && Object.keys(cursors).length > 0 && (
                <Button
                  disabled={locked}
                  onClick={() =>
                    void run({ kind: "mail", box, cursors }, "Loading…", (data) => {
                      setPages(prev => mergePage(prev, box, data, "append"));
                    })
                  }
                >
                  Load older mail
                </Button>
              )}
            </>
          )}
        </div>
      </div>
      {focusSettings && (
        <Dialog title="AI focus" onClose={() => showFocus(false)}
          actions={<Button onClick={() => showFocus(false)}>Done</Button>}>
          <div className={s.message}>
            <small>Zenith learns from what you open, file, send and move between Focused and Other. Your corrections take priority.</small>
            <small>For accounts you enable, {providerFor("focus")} also reviews sender domains, short subjects and sender trends. Email bodies stay out of this check. Up to 6 batches per day count towards the selected provider’s usage.</small>
            {manualFocus && <>
              <small>Opening Mail uses local priority. Running AI focus can wake Droid and use computer time.</small>
              <Button disabled={locked || syncing || !aiAccounts.length} onClick={()=>{
                showFocus(false);
                setFocusNotice("");
                void run({kind:"mail",box:"inbox",focusNow:true},"Reviewing mail…",data=>{
                  setNotice("");
                  applyFocus(data);
                });
              }}>Run AI focus</Button>
            </>}
            {sources?.map(a => (
              <div key={a.id}>
                <strong>{a.label}</strong>
                <div className={s.actions} style={{marginTop:8}}>
                  <Button disabled={locked} aria-pressed={aiAccounts.includes(a.id)} variant={aiAccounts.includes(a.id) ? "secondary" : "primary"}
                    onClick={() => configure(a.id,!aiAccounts.includes(a.id))}>
                    {aiAccounts.includes(a.id) ? "Turn off AI" : "Enable AI"}
                  </Button>
                  <Button variant="ghost" disabled={locked} onClick={() => configure(a.id,false,true)}>Reset learning</Button>
                </div>
              </div>
            ))}
            {error && <small role="alert">{error}</small>}
          </div>
        </Dialog>
      )}
      {showFolders && !edit && (
        <Dialog
          title="Mail folders"
          onClose={() => toggle(false)}
          actions={<Button onClick={() => toggle(false)}>Close</Button>}
        >
          {menu}
        </Dialog>
      )}
      {edit && (
        <Dialog
          title={edit.id ? "Edit folder" : "New folder"}
          onClose={() => {
            setEdit(undefined);
            setError("");
          }}
          onSubmit={(e) => {
            const form = new FormData(e.currentTarget);
            const name = String(form.get("name")).trim();
            if (!name) return setError("Enter a folder name.");
            void run(
              {
                kind: "folder",
                name,
                description: String(form.get("description")),
                ...(edit.id ? { id: edit.id } : {})
              },
              "Saving…",
              () => {
                setEdit(undefined);
                toggle(false);
              }
            );
          }}
          actions={
            <>
              {edit.id && (
                <Button
                  variant="danger"
                  disabled={locked}
                  onClick={() => {
                    if (confirm("Remove this folder and return its mail to Inbox?"))
                      void run({ kind: "removeFolder", id: edit.id }, "Removing…", () => {
                        setEdit(undefined);
                        go("inbox");
                      });
                  }}
                >
                  Delete
                </Button>
              )}
              <Button type="submit" variant="primary" disabled={locked}>
                Save folder
              </Button>
            </>
          }
        >
          <Field label="Name">
            <Input name="name" defaultValue={edit.name} required maxLength={60} />
          </Field>
          <Field label="What belongs here?">
            <Textarea
              name="description"
              rows={3}
              maxLength={300}
              defaultValue={edit.description}
              placeholder="Receipts, invoices and order confirmations"
            />
          </Field>
          {error && <small role="alert">{error}</small>}
        </Dialog>
      )}
      {writing && (
        <Compose
          sender={writing.sender}
          senders={senders}
          original={writing.original}
          close={() => setWriting(undefined)}
          done={(message) => {
            setWriting(undefined);
            setReceipt(message);
            setUndo(undefined);
            if (box !== "inbox") reload((n) => n + 1);
          }}
        />
      )}
      {opened && (
        <Dialog
          title={opened.subject}
          wide
          onClose={() => open(undefined)}
          actions={
            <>
              <Button onClick={() => open(undefined)}>Close</Button>
              {replySender && opened.box !== "sent" && (
                <Button
                  variant="primary"
                  onClick={() => {
                    setWriting({ sender: replySender, original: opened });
                    open(undefined);
                  }}
                >
                  {opened.box === "drafts" ? "Use as new" : "Reply"}
                </Button>
              )}
            </>
          }
        >
          <div className={s.message}>
            <strong>{opened.sender}</strong>
            <small>To {opened.recipient}</small>
            <small>
              {account(opened)} · {new Date(opened.time).toLocaleString()}
            </small>
            {process.env.NEXT_PUBLIC_ZENITH_WORKER === "1" && opened.box === "inbox" && !folder && (
              <Button disabled={locked} onClick={() => {
                const focused = !currentPriority;
                void run({kind:"priority",message:ref(opened),focused},"Moving…",()=>{
                  setItems(list => list.map(m => messageKey(m)===messageKey(opened) ? {...m,focused} : m));
                  open(undefined);
                });
              }}>Move to {currentPriority ? "Other" : "Focused"}</Button>
            )}
            {opened.box === "inbox" && (
              <Select
                aria-label="Move email"
                disabled={locked}
                value=""
                onChange={(e) => file(opened, e.target.value)}
              >
                <option value="" disabled>
                  Move to…
                </option>
                {folder ? <option value="inbox">Inbox</option> : <option value="auto">Sort with AI</option>}
                {state.folders
                  .filter((f) => f.id !== folder?.id)
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
              </Select>
            )}
            {error && <small role="alert">{error}</small>}
            <p>{opened.body || opened.preview || "No text in this message."}</p>
          </div>
        </Dialog>
      )}
    </ScreenFrame>
  );
}

function MailRow({
  mail: m,
  label,
  disabled,
  unread,
  onSort,
  onRead
}: {
  mail: MailItem;
  label: string;
  disabled: boolean;
  unread: boolean;
  onSort: (() => void) | undefined;
  onRead: () => void;
}) {
  const origin = useRef<{ x: number; y: number }>();
  const moved = useRef(0);
  const [offset, shift] = useState(0);
  const person = m.box === "inbox" ? m.sender : m.recipient;
  return (
    <div className={s.swipe}>
      {offset < 0 && <span>Sort</span>}
      <div
        className={s.row}
        style={{ transform: "translateX(" + offset + "px)" }}
        onTouchStart={(e) => {
          const t = e.touches[0];
          moved.current = 0;
          origin.current = t && onSort && !disabled ? { x: t.clientX, y: t.clientY } : undefined;
        }}
        onTouchMove={(e) => {
          const t = e.touches[0],
            start = origin.current;
          if (!t || !start) return;
          const dx = t.clientX - start.x;
          if (Math.abs(t.clientY - start.y) > Math.abs(dx)) {
            origin.current = undefined;
            shift(0);
            return;
          }
          moved.current = dx;
          shift(Math.max(-96, Math.min(0, dx)));
        }}
        onTouchCancel={() => {
          origin.current = undefined;
          shift(0);
        }}
        onTouchEnd={() => {
          if (origin.current && moved.current < -65 && !disabled) onSort?.();
          origin.current = undefined;
          shift(0);
        }}
      >
        <button
          disabled={disabled}
          className={s.rowMain}
          onClick={(e) => {
            if (e.detail === 0 || Math.abs(moved.current) < 10) onRead();
          }}
        >
          <div className={s.line}>
            <strong data-unread={unread}>
              {person.split("<")[0]?.replaceAll('"', "").trim() || person || "(Unknown)"}
            </strong>
            <small>{date(m.time)}</small>
          </div>
          <span>{m.subject}</span>
          <small>{m.preview}</small>
          <small className={s.accent}>{label}</small>
        </button>
        {onSort && (
          <Button disabled={disabled} variant="ghost" iconOnly aria-label={"Sort " + m.subject} onClick={onSort}>
            <Icon name="sparkle" />
          </Button>
        )}
      </div>
    </div>
  );
}
