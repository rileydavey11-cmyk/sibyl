const api = "https://api.factory.ai/api/v0";
export const validId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-][A-Za-z0-9_.:-]{0,199}$/.test(value);
export class Failure extends Error {
  constructor(readonly code: string, readonly status = 502) { super(code); }
}

export async function factory(key: string, path: string, signal: AbortSignal, body?: object) {
  const result = await fetch(api + path, {
    method: body ? "POST" : "GET", redirect: "manual", signal,
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
  if (result.status === 401) throw new Failure("factory_key");
  if (result.status === 403 && path.startsWith("/sessions"))
    throw new Failure(path.includes("/messages?") ? "messages_access" : "sessions_access");
  if (result.status === 403) throw new Failure("factory_access");
  if (result.status === 402 || result.status === 429) throw new Failure("factory_limit", 429);
  if (path==="/droid/execute" && [400,404,422].includes(result.status)) {
    const data = await result.json().catch(()=>null) as {code?:string;detail?:string;error?:{code?:string;detail?:string}}|null;
    const code = data?.code ?? data?.error?.code ?? "";
    const detail = data?.detail ?? data?.error?.detail ?? "";
    if (/^(?:model_(?:not_found|unavailable|unsupported)|(?:invalid|unknown|unsupported)_model)$/i.test(code) ||
        /(?:unknown|unsupported|invalid) model|model.{0,90}(?:unavailable|not (?:supported|found|available))/i.test(detail))
      throw new Failure("model_unavailable");
    throw new Failure(result.status===404 ? "not_found" : "execute_rejected");
  }
  if (result.status === 404) throw new Failure("not_found");
  if (result.status === 408 || result.status >= 500) throw new Failure("factory_unavailable");
  if (result.status !== (path === "/droid/execute" ? 202 : 200)) throw new Failure("factory_error");
  return result;
}

function wait(signal: AbortSignal, delay: number) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, delay);
    signal.addEventListener("abort", stop, { once: true });
  });
}

type Message = { seq?:number; createdAt?:number; role: string; id: string; content: { type: string; text?: string }[] };

function answer(messages: Message[], messageId: string) {
  // Synced pages can arrive newest first. Keep the supplied order on ties.
  const order = (field: "seq" | "createdAt") => messages.every(m => Number.isFinite(m[field]));
  const field = order("seq") ? "seq" : order("createdAt") ? "createdAt" : undefined;
  if (field) messages.sort((a,b) => a[field]! - b[field]!);
  const index = messages.findIndex(m => m.role === "user" && m.id === messageId);
  if (index < 0) return {status: messages.length ? "missing_prompt" : "empty"};
  let assistant = false;
  let text: string | undefined;
  for (const message of messages.slice(index + 1)) {
    if (message.role === "user") break;
    if (message.role !== "assistant") continue;
    // Never expose tool inputs, thinking or other session metadata in chat.
    assistant = true;
    if (!Array.isArray(message.content)) continue;
    const visible = message.content.filter(p => p.type === "text" && typeof p.text === "string")
      .map(p => p.text).join("\n").trim();
    if (visible) text = visible;
  }
  return {status: text ? "complete" : assistant ? "no_text" : "waiting", reply:text};
}

export type Turn = { sessionId: string; computerId: string; messageId: string };

export async function execute(key: string, body: object, signal: AbortSignal, expectedComputer?: string): Promise<Turn> {
  // A second POST could charge twice. Retry only reads, including initial 404s.
  const start = await factory(key, "/droid/execute", signal, body);
  const { sessionId, messageId, computerId } = await start.json() as Record<string, unknown>;
  if (!validId(sessionId) || !validId(messageId) || !validId(computerId)) throw new Failure("invalid_session");
  if (expectedComputer && computerId !== expectedComputer) throw new Failure("invalid_session");
  return { sessionId, messageId, computerId };
}

export const testPrompt = "Reply only with ZENITH_OK. Do not use tools.";

// Give each independent stage its own deadline, including reading the body.
// A caller cancellation must never start another fetch.
export async function bounded<T>(signal: AbortSignal, ms: number, code: string, work: (s: AbortSignal) => Promise<T>) {
  signal.throwIfAborted();
  const timer = AbortSignal.timeout(ms);
  try {
    return await work(AbortSignal.any([signal, timer]));
  } catch (error) {
    signal.throwIfAborted();
    if (timer.aborted || (error instanceof Error && error.name === "TimeoutError") ||
        (error instanceof Failure && error.code === "factory_unavailable"))
      throw new Failure(code, 504);
    throw error;
  }
}

type Reference = Omit<Turn, "messageId"> & { messageId?: string };

// Without a receipt (e.g. a lost execute response), check only the selected
// computer's latest session. The optional search is strictly for our fixed
// probe. Never fetch messages for a search hit on a different computer.
export async function lastTest(key: string, computerId: string, signal: AbortSignal, search = false, asleep = false) {
  if (!asleep) {
    try {
      const list = await bounded(signal, 7000, "list_timeout", async s => {
        const response = await factory(key, "/sessions?computerId=" + encodeURIComponent(computerId) + "&limit=1", s);
        return await response.json() as { sessions: { sessionId: string; computerId?: string }[] };
      });
      const item = list.sessions?.[0];
      if (item) {
        if (!validId(item.sessionId) || (item.computerId && item.computerId !== computerId))
          throw new Failure("invalid_session");
        return readTurn(key, { sessionId: item.sessionId, computerId }, signal, "fallback");
      }
    } catch (error) {
      if (!search || !(error instanceof Failure) || !["list_timeout","not_found"].includes(error.code)) throw error;
    }
  }
  if (!search) throw new Failure("no_test");
  // /sessions/search is a read-only POST. Don't list unfiltered account history.
  const hits = await bounded(signal, 7000, "search_timeout", async s => {
    const response = await factory(key, "/sessions/search", s, { query: testPrompt, limit: 1 });
    return await response.json() as {sessions: {sessionId:string}[]};
  });
  const sessionId = hits.sessions?.[0]?.sessionId;
  if (!validId(sessionId)) throw new Failure("no_test");
  return readTurn(key, {sessionId, computerId}, signal, "stored");
}

type ReadResult = {status:string; reply?:string};
export function missingReply(status: string) {
  const reasons: Record<string,string> = {
    sync_timeout:"Factory’s saved session check timed out.",
    starting:"Factory hasn’t synced the session yet.", empty:"The synced transcript is empty.",
    missing_prompt:"The saved messages don’t include the accepted prompt ID.",
    waiting:"Factory saved the prompt without a matching assistant reply.",
    no_text:"The assistant message has no visible text.", partial:"Factory returned an incomplete transcript.",
    running:"Droid is still running.", pending:"Factory still has this request queued."
  };
  return reasons[status] ?? "Factory hasn’t returned a matching reply.";
}

type ReadMode = "direct" | "early" | "fallback" | "stored";
export async function readTurn(key: string, turn: Reference, signal: AbortSignal, mode: ReadMode, countRead?: () => void): Promise<ReadResult> {
  if (mode !== "stored") {
    try {
      const direct = await readSession(key, turn, signal, mode, countRead);
      if (mode !== "fallback" || direct.reply || direct.status === "running" || direct.status === "pending") return direct;
    } catch (error) {
      if (mode === "direct" || !(error instanceof Failure) ||
          !["state_timeout","messages_timeout"].includes(error.code)) throw error;
    }
  }
  // Factory can also read a synced session without contacting the computer.
  // Never repeat the execute call, switch computers or retry auth failures.
  return readSession(key, turn, signal, "stored", countRead);
}

async function readSession(key: string, turn: Reference, signal: AbortSignal, mode: ReadMode, countRead?: () => void): Promise<ReadResult> {
  const stored = mode === "stored";
  const { sessionId, computerId } = turn;
  const session = "/sessions/" + encodeURIComponent(sessionId);
  const query = stored ? "" : "?computerId=" + encodeURIComponent(computerId);
  const read = async (messages: boolean, cursor = "") => {
    signal.throwIfAborted();
    const path = messages ? session + "/messages" + (query ? query + "&" : "?") + "limit=100" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : "") : session + query;
    countRead?.();
    if (mode === "direct") return (await factory(key, path, signal)).json();
    return bounded(signal, 6500, messages ? "messages_timeout" : "state_timeout", async s =>
      (await factory(key, path, s)).json());
  };
  try {
    const info = await read(false) as { status: string; computerId?: string; sessionId?: string };
    // A matched execute receipt already binds the two IDs. Without it,
    // a central search hit has to prove the computer as well.
    if (stored && (info.sessionId !== sessionId || (!turn.messageId && info.computerId !== computerId)))
      throw new Failure("invalid_session");
    if ((info.computerId && info.computerId !== computerId) || (info.sessionId && info.sessionId !== sessionId))
      throw new Failure("invalid_session");
    if (info.status === "pending" || info.status === "running") return { status: info.status };
    if (info.status !== "idle") throw new Failure("invalid_session");
    const messages: Message[] = [];
    const seen = new Set<string>();
    let cursor = "";
    for (;;) {
      const page = await read(true,cursor) as { messages:Message[]; pagination?:{hasMore?:boolean; nextCursor?:string} };
      if (!Array.isArray(page.messages)) throw new Failure("invalid_session");
      messages.push(...page.messages);
      if (!page.pagination?.hasMore) break;
      cursor = page.pagination.nextCursor ?? "";
      // Don't return an intermediate message as a completed answer.
      if (!cursor || seen.has(cursor) || seen.size >= 3) return {status:"partial"};
      seen.add(cursor);
    }
    let messageId = turn.messageId;
    if (!messageId) {
      const users = messages.filter(m => m.role === "user");
      const user = users[0];
      if (!user || users.length !== 1 || !validId(user.id) ||
        user.content?.length !== 1 || user.content[0]?.type !== "text" || user.content[0].text?.trim() !== testPrompt)
        throw new Failure("no_test");
      messageId = user.id;
    }
    return answer(messages, messageId);
  } catch (error) {
    if (error instanceof Failure && error.code === "not_found") return { status: "starting" };
    throw error;
  }
}

export async function run(key: string, body: object, signal: AbortSignal, expectedComputer?: string, accepted?: (turn:Turn) => void) {
  const turn = await execute(key, body, signal, expectedComputer);
  accepted?.(turn);
  // Reserve room for up to four reads per poll when the computer is slow.
  // Relay calls retain their original budget of two reads per poll.
  let reads = 44;
  for (let i = 0; i < 22 && reads >= (expectedComputer ? 4 : 2); i++) {
    // Longer app turns can run for five minutes without exhausting the
    // Worker subrequest budget. Keep quick replies and the relay responsive.
    const delay = accepted && i>=8 ? 23000 : expectedComputer && i<4 ? 1500 : 5000;
    await wait(signal, delay);
    const { reply } = await readTurn(key, turn, signal, expectedComputer ? (i < 3 ? "early" : "fallback") : "direct", () => {
      if (reads-- <= 0) throw new Failure("timeout",504);
    });
    if (reply) return reply;
  }
  throw new Failure("timeout", 504);
}
