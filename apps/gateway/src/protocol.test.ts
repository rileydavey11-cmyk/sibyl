import assert from "node:assert/strict";
import {
  WS_EVENTS,
  createRequestId,
  parseClientMessage,
  parseServerMessage
} from "@open-gpt-live/protocol";
import { test, vi } from "vitest";

test("request IDs use native UUIDs where available", () => {
  const crypto = globalThis.crypto;
  const native = vi.spyOn(crypto, "randomUUID");
  try {
    assert.match(createRequestId(), /^[0-9a-f-]{36}$/);
    assert.equal(native.mock.calls.length, 1);
  } finally {
    native.mockRestore();
  }
});

test("HTTP clients without randomUUID still generate distinct v4 request IDs", () => {
  const crypto = globalThis.crypto;
  vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
  try {
    const ids = Array.from({ length: 32 }, () => createRequestId());
    assert.equal(new Set(ids).size, ids.length);
    for (const id of ids) {
      assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

test("parseClientMessage accepts a complete audio chunk", () => {
  const result = parseClientMessage({
    type: WS_EVENTS.AUDIO_CHUNK,
    requestId: "audio-1",
    chunk: "AQID",
    mimeType: "audio/webm",
    sequence: 0,
    isFinal: true,
    turnMode: "ptt"
  });

  assert.deepEqual(result, {
    success: true,
    data: {
      type: WS_EVENTS.AUDIO_CHUNK,
      requestId: "audio-1",
      chunk: "AQID",
      mimeType: "audio/webm",
      sequence: 0,
      isFinal: true,
      turnMode: "ptt"
    }
  });
});

test("parseClientMessage rejects non-object and unknown messages", () => {
  assert.deepEqual(parseClientMessage(null), {
    success: false,
    error: "message must be a JSON object"
  });
  assert.deepEqual(parseClientMessage({ type: "future.event" }), {
    success: false,
    error: "unsupported message type: future.event"
  });
});

test("parseClientMessage rejects missing and invalid required fields", () => {
  assert.deepEqual(
    parseClientMessage({ type: WS_EVENTS.USER_TEXT, requestId: "request-1" }),
    { success: false, error: "user.text text must be a string" }
  );
  assert.deepEqual(
    parseClientMessage({
      type: WS_EVENTS.AUDIO_CHUNK,
      requestId: "audio-1",
      mimeType: "audio/webm",
      sequence: -1
    }),
    {
      success: false,
      error: "audio.chunk sequence must be a non-negative integer"
    }
  );
  assert.deepEqual(
    parseClientMessage({
      type: WS_EVENTS.VAD_SPEECH_END,
      requestId: "audio-1",
      endedAt: 42,
      reason: "unknown"
    }),
    {
      success: false,
      error: "vad.speech_end reason must be silence, manual, or cancelled"
    }
  );
});

test("parseServerMessage validates Gateway messages before browser state", () => {
  assert.deepEqual(
    parseServerMessage({
      type: WS_EVENTS.TTS_CHUNK,
      requestId: "reply-1",
      sequence: 0,
      chunk: "AQID",
      mimeType: "audio/mpeg",
      segmentIndex: 0,
      isFinal: true
    }),
    {
      success: true,
      data: {
        type: WS_EVENTS.TTS_CHUNK,
        requestId: "reply-1",
        sequence: 0,
        chunk: "AQID",
        mimeType: "audio/mpeg",
        segmentIndex: 0,
        isFinal: true
      }
    }
  );

  assert.deepEqual(
    parseServerMessage({
      type: WS_EVENTS.LLM_DONE,
      requestId: "reply-1",
      reason: "future"
    }),
    {
      success: false,
      error: "llm.done requires requestId and a valid reason"
    }
  );
});

test("provider selection is limited to supported values and the gateway advertises its configured Droid model", () => {
  const type = WS_EVENTS.SESSION_UPDATE;
  assert.equal(parseClientMessage({ type, settings: { chatProvider: "other" } }).success, false);
  for (const droidModelId of [false, "", "a".repeat(201)]) {
    assert.equal(parseClientMessage({ type, settings: { droidModelId } }).success, false);
  }
  const result = parseServerMessage({
    type: WS_EVENTS.SESSION_CONFIG,
    settings: { llmModel: "openrouter/free", chatProvider: "droid", sttModel: "test", speak: false, genUi: false },
    catalog: { llm: [], stt: [], tts: [], powerEstimates: { test: 74, invalid: -1 } },
    capabilities: { provider: "openrouter", droidModel: "Droid default", realtimeStt: false, genUi: false, tts: false }
  });
  assert.ok(result.success && result.data.type === WS_EVENTS.SESSION_CONFIG);
  assert.deepEqual(result.data.catalog.powerEstimates, { test: 74 });
  assert.equal(result.data.capabilities.droidModel, "Droid default");
  assert.equal(result.data.settings.chatProvider, "droid");
});
