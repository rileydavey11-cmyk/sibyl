"use client";

import { chatProviders, providerLocked, openRouterStatus } from "../lib/chat-providers";
import { ModelChoices } from "./ModelChoices";
import type { ReactNode } from "react";

import { useEffect, useRef, useState, type DragEvent } from "react";
import type { ModelCatalog, ModelPreset, SessionCapabilities, SessionSettings } from "@open-gpt-live/protocol";
import { Icon } from "./Icon";
import { VoiceWave } from "./VoiceWave";
import { VOICE_LABELS, type VoiceState } from "./voice-state";
import { ATTACHMENT_ACCEPT, type ComposerAttachment } from "./AttachmentClient";
import { AttachmentIcon, AttachmentTray } from "./AttachmentChips";
import { MentionPicker, type MentionItem } from "../features/media/ChatMedia";

interface ComposerProps {
  /** Who answers: the agent picker (shown before the model menu). */
  agentSlot?: ReactNode;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  canSend: boolean;
  /** Sibyl is busy: sending adds the message to the queue instead. */
  willQueue: boolean;
  connected: boolean;
  responding: boolean;
  voiceState: VoiceState;
  level: number;
  liveMode: boolean;
  pushToTalk: boolean;
  onToggleVoice: () => void;
  onHoldStart: () => void;
  onHoldEnd: () => void;
  onStop: () => void;
  catalog: ModelCatalog | null;
  settings: SessionSettings | null;
  activePresetId: string | null;
  capabilities: SessionCapabilities | null;
  onChangeSettings: (patch: Partial<SessionSettings>) => void;
  onOpenSettings: () => void;
  /** Spend in this session (USAGE_UPDATE), shown in the model menu. */
  sessionUsd?: number;
  economyMode?: boolean;
  onOpenUsage?: () => void;
  /** Files attached to the next message (uploading or ready). */
  attachments?: ComposerAttachment[];
  /** Attach button, drag-and-drop and pasted images. */
  onAddFiles?: (files: File[]) => void;
  onRemoveAttachment?: (localId: string) => void;
  /** Create mode (Chat | Image | Video | Audio) and its settings pill (features/media). */
  mediaControls?: ReactNode;
  /** A media mode is on: its settings pill replaces the chat model menu. */
  hideModelMenu?: boolean;
  /** Above the text box: picked references. */
  topSlot?: ReactNode;
  placeholder?: string;
  /** The @ picker: agents, media and files to reference. */
  mention?: {
    items: (query: string) => MentionItem[];
    onOpen: () => void;
    onPick: (item: MentionItem) => { insert: string; agentPrefix?: string };
  };
}

const HOLD_DELAY_MS = 320;
const MENTION_AT_CARET = /(^|\s)@([\w-]{0,30})$/;

/**
 * Two-row composer: message on top; model pill on the left; round voice and
 * send buttons on the right. Tap the voice button for hands-free
 * conversation, press and hold it to talk once.
 */
export function Composer(props: ComposerProps) {
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const holdTimer = useRef<number | null>(null);
  const holding = useRef(false);
  const [dragging, setDragging] = useState(false);
  const canAttach = Boolean(props.onAddFiles);
  const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");
  // The @ picker: open while the word at the caret starts with "@".
  const [mention, setMention] = useState<{ query: string; start: number; end: number } | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const mentionItems = mention && props.mention ? props.mention.items(mention.query) : [];
  const readMention = (element: HTMLTextAreaElement) => {
    if (!props.mention) return;
    const caret = element.selectionStart ?? element.value.length;
    const match = MENTION_AT_CARET.exec(element.value.slice(0, caret));
    if (!match) {
      setMention(null);
      return;
    }
    if (!mention) props.mention.onOpen();
    setMention({ query: match[2] ?? "", start: caret - (match[2]?.length ?? 0) - 1, end: caret });
    setMentionIndex(0);
  };
  const pickMention = (item: MentionItem) => {
    if (!mention || !props.mention) return;
    const picked = props.mention.onPick(item);
    const before = props.value.slice(0, mention.start);
    const after = props.value.slice(mention.end);
    const next = picked.agentPrefix ? `${picked.agentPrefix}${(before + after).replace(/^@\S+\s*/, "").trimStart()}` : `${before}${picked.insert}${after}`;
    props.onChange(next);
    setMention(null);
    const caret = picked.agentPrefix ? next.length : before.length + picked.insert.length;
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(caret, caret);
    });
  };

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 168)}px`;
    input.style.overflowY = input.scrollHeight > 168 ? "auto" : "hidden";
  }, [props.value]);

  const droid = props.settings?.chatProvider === "droid";
  const locked = providerLocked(props.capabilities, props.settings?.chatProvider);
  const chatOnly = locked || droid || props.activePresetId === "free";
  const voiceActive = props.liveMode || props.pushToTalk;
  const activePreset = props.catalog?.presets?.find((preset) => preset.id === props.activePresetId);
  const voiceModel = props.catalog?.voice?.find((model) => model.id === props.settings?.voiceModel);

  const pressStart = () => {
    if (props.liveMode || !props.connected) return;
    holding.current = false;
    holdTimer.current = window.setTimeout(() => {
      holding.current = true;
      props.onHoldStart();
    }, HOLD_DELAY_MS);
  };
  const pressEnd = (cancelled = false) => {
    if (holdTimer.current !== null) {
      window.clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
    if (holding.current) {
      holding.current = false;
      props.onHoldEnd();
      return;
    }
    if (!cancelled) props.onToggleVoice();
  };

  return (
    <div className={`composer${voiceActive ? " voiceOn" : ""}`}>
      <form
        className={`composerCard${dragging ? " dragging" : ""}`}
        onSubmit={(event) => {
          event.preventDefault();
          props.onSubmit();
        }}
        onDragOver={(event) => {
          if (!canAttach || !hasFiles(event)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          if (!dragging) setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(event) => {
          if (!canAttach || !hasFiles(event)) return;
          event.preventDefault();
          setDragging(false);
          const files = Array.from(event.dataTransfer.files);
          if (files.length) props.onAddFiles?.(files);
        }}
      >
        {dragging ? <div className="attachmentDrop" aria-hidden>Drop files to attach</div> : null}
        <AttachmentTray items={props.attachments ?? []} onRemove={(id) => props.onRemoveAttachment?.(id)} />
        {voiceActive ? (
          <div className="voiceRow" aria-live="polite">
            <VoiceWave state={props.voiceState} level={props.level} />
            <span className="voiceLabel">{VOICE_LABELS[props.voiceState]}</span>
            <span className="voiceHint">
              {props.pushToTalk
                ? "Release to send"
                : props.voiceState === "speaking"
                  ? "Start talking to interrupt"
                  : "Talk naturally — pauses are fine"}
            </span>
          </div>
        ) : null}

        {props.topSlot}
        {mention && props.mention ? (
          <MentionPicker items={mentionItems} active={mentionIndex} onHover={setMentionIndex} onPick={pickMention} />
        ) : null}
        <textarea
          ref={inputRef}
          className="composerInput"
          rows={1}
          aria-label="Message Zenith"
          aria-autocomplete={props.mention ? "list" : undefined}
          aria-expanded={props.mention ? Boolean(mention) : undefined}
          placeholder={props.placeholder ?? (props.liveMode ? "Or type a message…" : "Ask Zenith anything…")}
          value={props.value}
          onChange={(event) => {
            props.onChange(event.target.value);
            readMention(event.target);
          }}
          onClick={(event) => readMention(event.currentTarget)}
          onBlur={() => setMention(null)}
          onPaste={(event) => {
            if (!canAttach) return;
            const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith("image/"));
            if (files.length === 0) return;
            // Pasting a screenshot attaches it; pasted text still goes in the box.
            if (!event.clipboardData.getData("text/plain")) event.preventDefault();
            props.onAddFiles?.(files);
          }}
          onKeyDown={(event) => {
            if (mention && mentionItems.length) {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const step = event.key === "ArrowDown" ? 1 : -1;
                setMentionIndex((index) => (index + step + mentionItems.length) % mentionItems.length);
                return;
              }
              if ((event.key === "Enter" || event.key === "Tab") && !event.nativeEvent.isComposing) {
                event.preventDefault();
                pickMention(mentionItems[Math.min(mentionIndex, mentionItems.length - 1)]!);
                return;
              }
            }
            if (mention && event.key === "Escape") {
              event.preventDefault();
              setMention(null);
              return;
            }
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              props.onSubmit();
            }
          }}
        />

        <div className="composerBar">
          {canAttach ? (
            <>
              <input
                ref={fileRef}
                type="file"
                multiple
                accept={ATTACHMENT_ACCEPT}
                className="attachmentInput"
                tabIndex={-1}
                aria-hidden
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  event.target.value = "";
                  if (files.length) props.onAddFiles?.(files);
                }}
              />
              <button
                type="button"
                className="roundBtn attachBtn"
                aria-label="Attach files"
                title="Attach images, PDFs, documents or data"
                disabled={!props.connected}
                onClick={() => fileRef.current?.click()}
              >
                <AttachmentIcon size={18} />
              </button>
            </>
          ) : null}
          {props.hideModelMenu ? null : props.agentSlot}
          {!chatOnly && props.mediaControls}
          {props.hideModelMenu ? null : (
            <ModelMenu
              catalog={props.catalog}
              settings={props.settings}
              activePreset={activePreset}
              capabilities={props.capabilities}
              label={activePreset?.label ?? voiceModel?.label ?? "Models"}
              onChange={props.onChangeSettings}
              onOpenSettings={props.onOpenSettings}
              sessionUsd={props.sessionUsd}
              economyMode={props.economyMode}
              onOpenUsage={props.onOpenUsage}
            />
          )}

          <div className="composerActions">
            <button
              type="button"
              className={`roundBtn voiceBtn${props.liveMode ? " on" : ""}${props.pushToTalk ? " holding" : ""}`}
              aria-pressed={props.liveMode}
              aria-label={locked ? "Voice unavailable without a connected provider" : chatOnly ? (droid ? "Voice unavailable in Droid" : "Voice unavailable in Free") : props.liveMode ? "End voice conversation" : "Talk to Zenith (hold to talk once)"}
              title={locked ? "Connect a provider to use voice" : chatOnly ? "Select a voice-enabled OpenRouter preset" : props.liveMode ? "End voice" : "Tap for hands-free · hold to talk"}
              disabled={chatOnly || !props.connected || (props.responding && !props.liveMode && !props.pushToTalk)}
              onPointerDown={(event) => {
                event.preventDefault();
                pressStart();
              }}
              onPointerUp={(event) => {
                event.preventDefault();
                pressEnd();
              }}
              onPointerLeave={() => {
                if (holdTimer.current !== null || holding.current) pressEnd(true);
              }}
              onPointerCancel={() => pressEnd(true)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  props.onToggleVoice();
                }
              }}
            >
              {voiceActive ? (
                <VoiceWave state={props.voiceState} level={props.level} />
              ) : (
                <span className="staticWave" aria-hidden>
                  <i /><i /><i /><i /><i />
                </span>
              )}
            </button>
            {props.responding && props.canSend ? (
              <button type="button" className="roundBtn" onClick={props.onStop} aria-label="Stop the reply" title="Stop the reply">
                <Icon name="stop" size={15} />
              </button>
            ) : null}
            {props.responding && !props.canSend ? (
              <button type="button" className="roundBtn primary" onClick={props.onStop} aria-label="Stop the reply" title="Stop the reply">
                <Icon name="stop" size={16} />
              </button>
            ) : (
              <button
                type="submit"
                className={`roundBtn primary${props.willQueue ? " queueMode" : ""}`}
                disabled={!props.canSend}
                aria-label={props.willQueue ? "Add to queue" : "Send"}
                title={props.willQueue ? "Add to queue — sends when Zenith finishes" : "Send"}
              >
                <Icon name={props.willQueue ? "plus" : "arrowUp"} size={17} />
              </button>
            )}
          </div>
        </div>
      </form>
      <p className="disclaimer">Zenith can make mistakes. Double-check important answers.</p>
    </div>
  );
}

function formatSessionSpend(value: number): string {
  if (value === 0) return "$0.00";
  return value >= 0.01 ? `$${value.toFixed(2)}` : `$${value.toFixed(4)}`;
}

/** Search + presets + voice brains, in a compact popover. */
function ModelMenu(props: {
  catalog: ModelCatalog | null;
  settings: SessionSettings | null;
  activePreset?: ModelPreset;
  capabilities: SessionCapabilities | null;
  label: string;
  onChange: (patch: Partial<SessionSettings>) => void;
  onOpenSettings: () => void;
  sessionUsd?: number;
  economyMode?: boolean;
  onOpenUsage?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", escape);
    };
  }, [open]);

  const droid = props.settings?.chatProvider === "droid";
  const remote = props.capabilities?.droidRemote;
  const locked = providerLocked(props.capabilities, props.settings?.chatProvider);
  const noneAvailable = chatProviders.every(provider => providerLocked(props.capabilities, provider));
  const models = props.capabilities?.droidModels ?? [];
  const selectedId = props.settings?.droidModelId;
  const selectedModel = models.find((model) => model.id === selectedId);
  const label = locked ? (noneAvailable ? "No provider" : "Select provider")
    : !droid ? props.label : selectedId || remote ? selectedModel?.label ?? "Select model" : "Droid";
  return (
    <div className="modelMenu" ref={rootRef}>
      <button
        type="button"
        className="modelPill"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="modelPillIcon" aria-hidden>
          <Icon name={locked ? "lock" : "layers"} size={19} />
        </span>
        <span className="modelPillLabel" title={droid ? `Droid · ${label}` : label}>{label}</span>
        {!locked && props.activePreset ? <span className="badge">Auto</span> : null}
        <Icon name="chevronDown" size={14} />
      </button>

      {open ? (
        <div className="popover" role="menu">
          {props.capabilities?.provider === "openrouter" ? (
            <div className="segmented providerPicker" role="group" aria-label="Chat provider">
              {chatProviders.map((provider) => {
                const unavailable = providerLocked(props.capabilities, provider);
                const selected = !unavailable && (provider === "droid") === droid;
                const name = provider === "droid" ? (remote ? "Droid remote" : "Droid") : "OpenRouter";
                return (
                  <button key={provider} type="button" role="menuitemradio" aria-checked={selected}
                    className={selected ? "active" : ""}
                    disabled={unavailable}
                    aria-label={unavailable ? name + ", locked" : name}
                    onClick={() => {
                      setQuery("");
                      if (!selected) props.onChange({ chatProvider: provider });
                    }}>
                    {unavailable && <Icon name="lock" size={15} />}
                    {name}
                  </button>
                );
              })}
            </div>
          ) : null}
          {locked ? (
            <p className="providerNote" role="status">
              {noneAvailable && props.capabilities?.openRouterCheck ? openRouterStatus(props.capabilities)
                : noneAvailable ? "No AI provider connected. Connect an account to use chat." : "Choose a connected provider to use chat."}
              {process.env.NEXT_PUBLIC_ZENITH_WORKER === "1" && <a href="/settings"> Manage accounts</a>}
            </p>
          ) : (
            <>
              {remote && droid ? (
                <p className="providerNote">Chat history goes to Factory. Remote usage may be billed separately.</p>
              ) : null}
              <input
                className="popoverSearch"
                autoFocus={window.matchMedia("(pointer: fine)").matches}
                aria-label="Search models"
                placeholder={droid ? "Search Droid models…" : "Search models…"}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />

              <ModelChoices catalog={props.catalog} capabilities={props.capabilities} settings={props.settings}
                activePreset={props.activePreset} query={query} onPick={(patch) => {
                  props.onChange(patch);
                  setQuery("");
                  setOpen(false);
                }} />
            </>
          )}
          <div className="popoverDivider" />
          <button
            type="button"
            className="popoverItem"
            onClick={() => {
              setOpen(false);
              props.onOpenSettings();
            }}
          >
            <span className="monogram ghost">
              <Icon name="sliders" size={14} />
            </span>
            <span className="popoverLabel">All models &amp; voice settings</span>
            <span className="popoverChevron" aria-hidden>›</span>
          </button>
          {!locked && !droid && props.sessionUsd !== undefined && props.onOpenUsage ? (
            <button
              type="button"
              className="popoverItem usageSpend"
              title="Usage & budgets"
              onClick={() => {
                setOpen(false);
                props.onOpenUsage?.();
              }}
            >
              <span className="popoverLabel">This session</span>
              {props.economyMode ? <span className="badge subtle">Economy</span> : null}
              <span className="usageAmount">{formatSessionSpend(props.sessionUsd)}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
