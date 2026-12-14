"use client";

import { presetPriceShort } from "../lib/pricing";
import { useState } from "react";
import type { ModelCatalog, SessionSettings } from "@open-gpt-live/protocol";
import type { ConversationSummary } from "../lib/conversations";
import Link from "next/link";
import { Icon } from "./Icon";
import { useRailEntries } from "./AppRail";
import { useAppSession } from "../lib/app-session";
import { ProjectHistory } from "./ProjectHistory";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

interface SidebarProps {
  open: boolean;
  catalog: ModelCatalog | null;
  settings: SessionSettings | null;
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  onNewChat: () => void;
  onOpenConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onApplyPreset: (settings: Partial<SessionSettings>) => void;
  /** Unused: Settings lives in the rail now. Optional until the chat screen stops passing it. */
  onOpenSettings?: () => void;
  onClose: () => void;
}

const PRESET_INITIAL: Record<string, string> = {
  cheapest: "C",
  free: "0",
  balanced: "B",
  fastest: "F",
  best: "Q"
};

export function Sidebar(props: SidebarProps) {
  const places = useRailEntries().filter((entry) => entry.place !== "chat");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const { currentWorkspaceId, user } = useAppSession();

  const presets = props.catalog?.presets ?? [];
  const isActivePreset = (preset: { settings: Partial<SessionSettings> }) =>
    Boolean(props.settings) && props.settings?.chatProvider !== "droid" &&
    Object.entries(preset.settings).every(
      ([key, value]) => props.settings?.[key as keyof SessionSettings] === value
    );

  return (
    <aside className={`sidebar${props.open ? " open" : ""}`} aria-label="Conversations">
      <WorkspaceSwitcher />

      {/* Phones have no rail: the workspace and the rail groups live here (the inbox bell is in the top bar). */}
      <nav className="sidebarPlaces mobileOnly" aria-label="Zenith">
        <ul>
          {places.map((entry) => (
            <li key={entry.place}>
              <Link className="sidebarPlace" href={entry.href} aria-label={entry.label} onClick={props.onClose}>
                <Icon name={entry.icon} />
                <span className="itemLabel">{entry.name}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="sidebarHead">
        <span className="sidebarTitle">Chat</span>
        <button
          type="button"
          className="iconBtn"
          aria-label="Search conversations"
          onClick={() => { setQuery(""); setSearching((value) => !value); }}
        >
          <Icon name="search" />
        </button>
        <button type="button" className="iconBtn mobileOnly" aria-label="Close sidebar" onClick={props.onClose}>
          <Icon name="close" />
        </button>
      </div>

      <button type="button" className="newChat" onClick={props.onNewChat}>
        <Icon name="plus" size={16} />
        New chat
        <Icon name="sparkle" size={15} />
      </button>

      {searching ? (
        <input
          className="sidebarSearch"
          autoFocus
          placeholder="Search conversations"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      ) : null}

      {presets.length > 0 ? (
        <details className="sidebarSection presetList">
          <summary>
            <Icon name="layers" size={14} /> Model presets
          </summary>
          <ul>
            {presets.map((preset) => (
              <li key={preset.id}>
                <button
                  type="button"
                  className={`sidebarItem preset-${preset.id}${isActivePreset(preset) ? " active" : ""}`}
                  onClick={() => props.onApplyPreset(preset.settings)}
                  title={`Use the ${preset.label} models`}
                >
                  <span className="itemBadge">{PRESET_INITIAL[preset.id] ?? preset.label[0]}</span>
                  <span className="itemLabel">{preset.label}</span>
                  {presetPriceShort(preset) ? (
                    <span className="itemMeta" title={presetPriceShort(preset)!.title}>
                      {presetPriceShort(preset)!.text}
                    </span>
                  ) : null}
                  {isActivePreset(preset) ? <Icon name="check" size={14} className="itemCheck" /> : null}
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <ProjectHistory
        key={JSON.stringify([currentWorkspaceId, user?.id])}
        workspaceId={currentWorkspaceId}
        open={props.open}
        query={query}
        conversations={props.conversations}
        activeConversationId={props.activeConversationId}
        onOpenConversation={props.onOpenConversation}
        onDeleteConversation={props.onDeleteConversation}
      />
    </aside>
  );
}
