"use client";

import { useEffect, useMemo, useState } from "react";
import { WS_EVENTS, type ChatProject, type ConversationSummary, type ProjectAction, type ProjectState } from "@open-gpt-live/protocol";
import { groupByDay } from "../lib/conversations";
import { useGateway } from "../lib/gateway";
import { Button, Dialog, Field, Input, Select, Textarea } from "./ui";
import { Icon } from "./Icon";

type Editor =
  | { kind: "edit"; project?: ChatProject }
  | { kind: "delete"; project: ChatProject }
  | { kind: "move"; chat: ConversationSummary };

interface Props {
  workspaceId: string;
  open: boolean;
  query: string;
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  onOpenConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
}

export function ProjectHistory({ workspaceId, open, query, conversations, activeConversationId, onOpenConversation, onDeleteConversation }: Props) {
  const { connected, send, subscribe } = useGateway();
  const [state, setState] = useState<ProjectState>();
  const [busy, setBusy] = useState<ProjectAction["kind"]>();
  const [editor, setEditor] = useState<Editor>();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [collapsedMatches, setCollapsedMatches] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState("");
  const projects = state?.projects ?? [];
  const needle = query.trim().toLowerCase();

  useEffect(() => subscribe((message) => {
    if (message.type !== WS_EVENTS.PROJECTS_RESULT || message.workspaceId !== workspaceId) return;
    if (message.state) setState(message.state);
    if (message.kind !== "list") {
      setBusy(undefined);
      if (!message.error) {
        setEditor(undefined);
        setSummary(message.summary ?? "");
      }
    }
    if (message.error) {
      setError(message.error);
      if (message.kind !== "list") send({ type: WS_EVENTS.PROJECTS_REQUEST, workspaceId, action: { kind: "list" } });
    }
  }), [subscribe, send, workspaceId]);

  useEffect(() => {
    setError("");
    if (!connected) {
      setBusy(undefined);
      setEditor(undefined);
      return;
    }
    // Let the gateway provider send session.workspace before this workspace's list request.
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) send({ type: WS_EVENTS.PROJECTS_REQUEST, workspaceId, action: { kind: "list" } });
    });
    return () => { cancelled = true; };
  }, [connected, workspaceId, send]);

  useEffect(() => {
    if (open && connected) send({ type: WS_EVENTS.PROJECTS_REQUEST, workspaceId, action: { kind: "list" } });
  }, [open, connected, workspaceId, send]);

  function request(action: ProjectAction) {
    setError("");
    if (busy) return;
    if (send({ type: WS_EVENTS.PROJECTS_REQUEST, workspaceId, action })) setBusy(action.kind);
    else setError("Disconnected. Try again when online.");
  }

  function close() {
    if (!busy) {
      setEditor(undefined);
      setError("");
    }
  }

  const { recent, members } = useMemo(() => {
    const recent: ConversationSummary[] = [];
    const members = new Map<string, ConversationSummary[]>();
    for (const chat of conversations) {
      if (needle && !chat.title.toLowerCase().includes(needle)) continue;
      const id = state?.assignments[chat.id];
      if (!id) recent.push(chat);
      else {
        if (!members.has(id)) members.set(id, []);
        members.get(id)!.push(chat);
      }
    }
    return { recent, members };
  }, [conversations, state, needle]);

  useEffect(() => setCollapsedMatches(new Set()), [needle]);

  const disabled = !connected || !state || Boolean(busy);
  const limited = !needle && !showAll;
  const chatRow = (chat: ConversationSummary) => (
    <li key={chat.id} className="historyRow">
      <button type="button" className={`historyItem${chat.id === activeConversationId ? " active" : ""}`}
        onClick={() => onOpenConversation(chat.id)} title={chat.title}>
        {chat.title}
      </button>
      <button type="button" className="iconBtn" disabled={disabled} aria-label={`Manage “${chat.title}”`}
        onClick={() => setEditor({ kind: "move", chat })}>
        <span className="chatMenuDots" aria-hidden="true">•••</span>
      </button>
    </li>
  );

  return (
    <div className="sidebarHistory">
      <section className="sidebarSection">
        <h3 className="projectHeading"><Icon name="history" size={16} />Recents</h3>
        {recent.length === 0 && !needle && <p className="sidebarEmpty">No unassigned chats</p>}
        {needle && !recent.length && !members.size && <p className="sidebarEmpty">No conversations match.</p>}
        {groupByDay(limited ? recent.slice(0, 4) : recent).map((group) => (
          <div key={group.label}>
            {showAll && !needle && <h3>{group.label}</h3>}
            <ul>{group.items.map(chatRow)}</ul>
          </div>
        ))}
        {!needle && recent.length > 4 &&
          <Button variant="ghost" size="sm" onClick={() => setShowAll(!showAll)}>{showAll ? "Show less" : "Show all (" + recent.length + ")"}</Button>}
      </section>

      <section className="sidebarSection projectSection">
        <div className="projectBar">
          <h3 className="projectHeading"><Icon name="folder" size={16} />Projects</h3>
          <button className="iconBtn" type="button" aria-label="Organise unassigned chats with AI"
            title="Organise unassigned chats with AI" disabled={disabled || !projects.length}
            onClick={() => request({ kind: "organise" })}><Icon name="sparkle" size={20} /></button>
          <button className="iconBtn" type="button" aria-label="New project" title="New project"
            disabled={disabled} onClick={() => setEditor({ kind: "edit" })}><Icon name="plus" /></button>
        </div>
        <div role="status" className="projectStatus">
          {busy === "organise" ? "Organising chats…" : summary}
          {!editor && error && <span role="alert">{error}</span>}
          {Boolean(state?.undo.length) && <Button variant="link" disabled={disabled} onClick={() => request({ kind: "undo" })}>
            Undo AI moves ({state?.undo.length})
          </Button>}
        </div>
        <ul>
          {projects.map((project) => {
            const items = members.get(project.id) ?? [];
            const visible = needle ? !collapsedMatches.has(project.id) : expanded.has(project.id);
            if (needle && !items.length) return null;
            return (
              <li key={project.id}>
                <div className="projectBar">
                  <button className="sidebarItem" type="button" aria-expanded={visible} title={project.description || project.name}
                    onClick={() => (needle ? setCollapsedMatches : setExpanded)((old) => {
                      const next = new Set(old);
                      if (next.has(project.id)) next.delete(project.id);
                      else next.add(project.id);
                      return next;
                    })}>
                    <Icon name="chevronDown" size={15} />
                    <span className="itemLabel">{project.name}</span>
                    <span className="itemMeta">{items.length}</span>
                  </button>
                  <button className="iconBtn" type="button" disabled={disabled} aria-label={`Edit “${project.name}”`}
                    onClick={() => setEditor({ kind: "edit", project })}><Icon name="pencil" size={16} /></button>
                </div>
                {visible && (items.length ? <ul className="projectMembers">{items.map(chatRow)}</ul> :
                  <p className="sidebarEmpty">No conversations</p>)}
              </li>
            );
          })}
        </ul>
      </section>

      {editor?.kind === "edit" && (
        <Dialog title={editor.project ? "Edit project" : "New project"} onClose={close}
          onSubmit={(event) => {
            const data = new FormData(event.currentTarget);
            const name = String(data.get("name")).trim();
            if (!name) return setError("Enter a project name.");
            request({ kind: "save", id: editor.project?.id, name, description: String(data.get("description")).trim() });
          }}
          actions={<>
            {editor.project && <Button variant="danger" disabled={disabled}
              onClick={() => setEditor({ kind: "delete", project: editor.project! })}>Delete</Button>}
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={disabled}>Save</Button>
          </>}>
          <Field label="Name"><Input name="name" required maxLength={80} defaultValue={editor.project?.name} /></Field>
          <Field label="Description (optional)">
            <Textarea name="description" rows={4} maxLength={600} placeholder="Topics and criteria for matching chats"
              defaultValue={editor.project?.description} />
          </Field>
          {error && <span role="alert">{error}</span>}
        </Dialog>
      )}
      {editor?.kind === "delete" && (
        <Dialog title="Delete project?" onClose={close} actions={<>
          <Button onClick={close}>Cancel</Button>
          <Button variant="danger" disabled={disabled} onClick={() => request({ kind: "delete", id: editor.project.id })}>Delete project</Button>
        </>}>
          <p>Conversations in “{editor.project.name}” will return to Recents. All messages will be kept.</p>
          {error && <span role="alert">{error}</span>}
        </Dialog>
      )}
      {editor?.kind === "move" && (
        <Dialog title="Manage conversation" onClose={close}
          onSubmit={(event) => {
            const projectId = String(new FormData(event.currentTarget).get("project"));
            request({ kind: "assign", conversationId: editor.chat.id, projectId: projectId || null });
          }}
          actions={<>
            <Button variant="danger" iconOnly aria-label="Delete conversation" disabled={disabled} onClick={() => {
              if (window.confirm("Delete this conversation and all its messages?")) {
                onDeleteConversation(editor.chat.id);
                close();
              }
            }}><Icon name="trash" /></Button>
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={disabled}>Save</Button>
          </>}>
          <strong>{editor.chat.title}</strong>
          <Field label="Project">
            <Select aria-label="Project" name="project" defaultValue={state?.assignments[editor.chat.id] ?? ""}>
              <option value="">Unassigned</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Field>
          {error && <span role="alert">{error}</span>}
        </Dialog>
      )}
    </div>
  );
}
