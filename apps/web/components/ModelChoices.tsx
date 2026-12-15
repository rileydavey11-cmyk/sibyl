"use client";

import { useState } from "react";
import type { ModelCatalog, ModelOption, ModelPreset, SessionCapabilities, SessionSettings } from "@open-gpt-live/protocol";
import { useVoiceEngineMenuItems } from "../features/voice-engine";
import { benchmarkDate, modelFigures, powerReference } from "../lib/model-comparison";
import { presetPriceShort } from "../lib/pricing";
import { Icon } from "./Icon";

const storageKey = "sibyl.model-favourites.v1";

function readFavourites(): Set<string> {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]");
    if (Array.isArray(saved)) return new Set(saved.filter((id) => typeof id === "string"));
  } catch { /* Storage may be unavailable in private browsing. */ }
  return new Set();
}

interface Choice {
  key: string;
  label: string;
  detail?: string;
  model?: ModelOption;
  selected: boolean;
  disabled?: boolean;
  title?: string;
  patch: Partial<SessionSettings>;
}

export function ModelChoices(props: {
  catalog: ModelCatalog | null;
  capabilities: SessionCapabilities | null;
  settings: SessionSettings | null;
  activePreset?: ModelPreset;
  query: string;
  onPick: (patch: Partial<SessionSettings>) => void;
}) {
  const { catalog, capabilities, settings, activePreset, onPick } = props;
  const [favourites, setFavourites] = useState(readFavourites);
  const engines = useVoiceEngineMenuItems();
  const droid = settings?.chatProvider === "droid";
  const free = activePreset?.id === "free";
  const needle = props.query.trim().toLowerCase();
  const groups = new Map<string, Choice[]>();
  const pinned: Choice[] = [];
  const add = (group: string, choice: Choice) => {
    if (needle && ![choice.label, choice.model?.id, choice.detail].some((s) => s?.toLowerCase().includes(needle))) return;
    if (favourites.has(choice.key)) pinned.push(choice);
    else {
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group)!.push(choice);
    }
  };
  const toggle = (key: string) => {
    const next = new Set(favourites);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setFavourites(next);
    try { window.localStorage.setItem(storageKey, JSON.stringify([...next])); } catch { /* Keep in memory. */ }
  };

  const models = capabilities?.droidModels ?? [];
  const selectedId = settings?.droidModelId;
  if (droid) {
    const fallback = capabilities?.droidModel;
    if (!fallback) return <p className="providerNote">Droid unavailable. Select OpenRouter to continue chatting.</p>;
    const rank = (model: ModelOption) =>
      model.id === selectedId ? 0 : model.description === "ChatGPT plan" ? 1 :
      model.description !== "Droid" ? 2 : model.id.startsWith("gpt-") ? 3 : 4;
    if (!capabilities?.droidRemote) add("Droid models", {
      key: "droid-default", label: fallback === "Droid default" ? fallback : `Default · ${fallback}`,
      model: models.find((m) => m.id === fallback) ?? models.find((m) => m.id === "auto"), selected: !selectedId,
      patch: { chatProvider: "droid", droidModelId: null }
    });
    for (const model of [...models].sort((a, b) => rank(a) - rank(b))) {
      add("Droid models", {
        key: "droid:" + model.id, label: model.label, detail: model.description, model,
        selected: model.id === selectedId, patch: { chatProvider: "droid", droidModelId: model.id }
      });
    }
  } else {
    for (const preset of catalog?.presets ?? []) {
      const price = presetPriceShort(preset);
      const model = catalog?.llm.find((m) => m.id === preset.settings.llmModel);
      add("Auto-picked presets", {
        key: "preset:" + preset.id, label: preset.label, model, selected: preset.id === activePreset?.id,
        detail: preset.id === "free" ? "Chat only · $0" : price ? `${price.text}/100` : "Auto",
        title: price?.title, patch: preset.settings
      });
    }
    if (!free && engines) {
      for (const engine of engines.rows) {
        add("Voice engine", {
          key: "engine:" + engine.id, label: engine.label, detail: engine.price ?? "Voice engine",
          selected: engine.id === engines.active, disabled: engine.disabled,
          model: engine.id === "sibyl" ? catalog?.voice?.find((m) => m.id === settings?.voiceModel) : undefined,
          title: engine.disabled ? engines.blocked : undefined, patch: { voiceEngine: engine.id }
        });
      }
    }
    for (const model of free ? [] : catalog?.voice ?? []) {
      add("Voice brain", {
        key: "voice:" + model.id, label: model.label, model, selected: model.id === settings?.voiceModel,
        detail: model.latencyMs === undefined ? "Voice" : `Voice · ${(model.latencyMs / 1000).toFixed(1)}s`,
        patch: { voiceModel: model.id }
      });
    }
    for (const model of catalog?.llm ?? []) {
      // Free is already selectable as a preset. Keep one star for it.
      if (model.id === "openrouter/free" && catalog?.presets?.some((p) => p.id === "free")) continue;
      add("Deep work", {
        key: "llm:" + model.id, label: model.label, detail: "Chat", model,
        selected: model.id === settings?.llmModel, patch: { llmModel: model.id }
      });
    }
  }

  const section = (name: string, choices: Choice[]) => (
    <div className="modelSection" role="group" aria-label={name} key={name}>
      <p className="popoverSection">{name}</p>
      {choices.map((choice) => {
        const starred = favourites.has(choice.key);
        const { usage, power } = modelFigures(choice.model, models, catalog?.powerEstimates);
        return (
          <div className={`modelRow${choice.selected ? " selected" : ""}`} key={choice.key}>
            <button type="button" className="popoverItem modelSelect" role="menuitemradio"
              aria-checked={choice.selected} title={choice.title ?? choice.model?.id}
              disabled={choice.disabled} onClick={() => onPick(choice.patch)}>
              <span className="modelName">
                <span className="popoverLabel">{choice.label}</span>
                <span className="modelDetail">
                  {choice.selected ? <Icon name="check" size={13} className="popoverCheck" /> : null}
                  {choice.detail}
                </span>
              </span>
              <span className="modelMetric" aria-label={`Usage ${usage || "unavailable"}`}>{usage}</span>
              <span className="modelMetric" aria-label={`Power ${power || "unavailable"}`}>{power}</span>
            </button>
            <button type="button" className="modelStar" role="menuitemcheckbox" aria-checked={starred}
              aria-label={`${starred ? "Remove" : "Add"} ${choice.label} ${starred ? "from" : "to"} favourites`}
              onClick={() => toggle(choice.key)}>
              <Icon name="star" size={20} />
            </button>
          </div>
        );
      })}
    </div>
  );

  return (
    <>
      {droid && selectedId && !models.some((m) => m.id === selectedId) ? (
        <p className="providerNote" role="alert">Your saved model is unavailable. Choose another Droid model.</p>
      ) : null}
      {droid && !models.length ? <p className="providerNote">Check your Droid sign-in and restart Zenith to load models.</p> : null}
      <details className="modelGuide">
        <summary><span>Model <Icon name="chevronDown" size={12} /></span><span>Usage</span><span>Power</span></summary>
        <p><strong>1× = GPT-6.2 Sol.</strong> {droid
          ? "Usage estimates compare equal token counts. ChatGPT uses the matching Droid rate. Your plan may count usage differently."
          : "Relative OpenRouter text prices for 16,000 input and 1,300 output tokens. Presets show their chat model. Audio and tools cost extra."}</p>
        <p><strong>100 = {powerReference}.</strong> Power estimates use Factory’s engineering tests ({benchmarkDate}), other benchmarks or similar models.</p>
        <p>Auto, Free and unresolved defaults use typical model scores. Blank cells mean there’s no reliable comparison.</p>
      </details>
      {pinned.length ? section("Favourites", pinned) : null}
      {[...groups].map(([name, choices]) => section(name, choices))}
      {!droid && !free && !needle && engines?.blocked ? <p className="providerNote">{engines.blocked}</p> : null}
      {!pinned.length && !groups.size ? <p className="popoverEmpty">No models match “{props.query}”.</p> : null}
    </>
  );
}
