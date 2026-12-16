import { GoogleGenAI } from "@google/genai";
import { redactSecrets, safeLogWarn } from "./security";

export function createGeminiSdkClient(apiKey?: string): GoogleGenAI {
  const resolvedKey = apiKey?.trim() || process.env.GEMINI_API_KEY?.trim() || "";
  return new GoogleGenAI({
    apiKey: resolvedKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

export type GeminiCallMode = "sculpt" | "critic" | "director";

export interface GeminiAttemptRecord {
  model: string;
  ok: boolean;
  ms: number;
  firstChunkMs?: number;
  reason?: string;
}

/**
 * Public Gemini model cascade for 3D voxel blueprint sculpting & critique:
 *  - `gemini-4-hydrogen`: primary Gemini 4 Hydrogen model
 *  - `gemini-4-neon`: Gemini 4 Neon fallback
 *  - `gemini-3.8-flash`: Gemini 3.8 Flash safety-net model
 */
export const DEFAULT_HYDROGEN_MODELS = [
  "gemini-4-hydrogen",
] as const;

export const DEFAULT_NEON_MODELS = ["gemini-4-neon"] as const;

export const DEFAULT_GEMINI_SAFETY_NET_MODELS = [
  "gemini-3.8-flash",
] as const;

const MODEL_ID_RE = /^[a-zA-Z0-9._-]+$/;
const HYDROGEN_MODEL_RE = /^gemini-[0-9.]+-hydrogen(?:$|[-_.])/i;
const MODERN_NO_BUDGET_MODEL_RE = /^gemini-(?:4|3\.8)(?:$|[-_.])/i;

export function isHydrogenModel(model: string): boolean {
  const clean = String(model ?? "").trim().replace(/^models\//, "");
  return HYDROGEN_MODEL_RE.test(clean);
}

function isModernNoBudgetModel(model: string): boolean {
  const clean = String(model ?? "").trim().replace(/^models\//, "");
  return MODERN_NO_BUDGET_MODEL_RE.test(clean);
}

interface ModelHealthEntry {
  cooldownUntil: number;
  hardUnavailable: boolean;
  consecutiveFailures: number;
  lastReason: string;
}

// Bounded primitive-only per-isolate circuit-breaker health map (never stores secrets or I/O handles)
const modelHealthMap = new Map<string, ModelHealthEntry>();
const MAX_HEALTH_ENTRIES = 128;

export function resetModelHealthForTesting(): void {
  modelHealthMap.clear();
}

function recordModelSuccess(model: string): void {
  modelHealthMap.delete(model);
}

function recordModelFailure(model: string, httpStatus: number | undefined, reason: string): void {
  const now = Date.now();
  if (modelHealthMap.size >= MAX_HEALTH_ENTRIES && !modelHealthMap.has(model)) {
    for (const [k, v] of modelHealthMap.entries()) {
      if (v.cooldownUntil <= now) modelHealthMap.delete(k);
    }
    if (modelHealthMap.size >= MAX_HEALTH_ENTRIES) {
      const oldestKey = modelHealthMap.keys().next().value;
      if (oldestKey) modelHealthMap.delete(oldestKey);
    }
  }

  const prev = modelHealthMap.get(model);
  const consecutiveFailures = (prev?.consecutiveFailures ?? 0) + 1;
  const isNotFoundOrDenied =
    httpStatus === 404 ||
    httpStatus === 403 ||
    /model not found|not_found|permission_denied|not supported for generatecontent/i.test(reason);
  const isOverloadedOrTimeout =
    httpStatus === 429 ||
    httpStatus === 503 ||
    httpStatus === 529 ||
    /FirstByteTimeout|RESOURCE_EXHAUSTED|UNAVAILABLE|high demand|overloaded/i.test(reason);

  let cooldownMs = 8_000;
  if (isNotFoundOrDenied) {
    cooldownMs = 10 * 60_000;
  } else if (isOverloadedOrTimeout) {
    cooldownMs = Math.min(60_000, 20_000 * Math.min(3, consecutiveFailures));
  } else if (httpStatus && httpStatus >= 500) {
    cooldownMs = 14_000;
  }

  modelHealthMap.set(model, {
    cooldownUntil: now + cooldownMs,
    hardUnavailable: isNotFoundOrDenied,
    consecutiveFailures,
    lastReason: reason.slice(0, 120),
  });
}

function orderTierByHealth(models: readonly string[], now: number): string[] {
  const healthy: string[] = [];
  const softCooled: string[] = [];
  const hardCooled: string[] = [];

  for (const m of models) {
    const h = modelHealthMap.get(m);
    if (!h || h.cooldownUntil <= now) {
      healthy.push(m);
    } else if (h.hardUnavailable) {
      hardCooled.push(m);
    } else {
      softCooled.push(m);
    }
  }

  // Always try healthy endpoints first, then soft-cooled (503/429/timeout) endpoints, and only
  // re-probe hard-404 endpoints if no healthy or soft-cooled endpoints exist in the tier.
  if (healthy.length > 0 || softCooled.length > 0) {
    return [...healthy, ...softCooled];
  }
  return [...hardCooled];
}

export function parseModelList(raw?: string | readonly string[] | null): string[] {
  if (!raw) return [];
  const items = typeof raw === "string" ? raw.split(",") : raw;
  const out: string[] = [];
  for (const item of items) {
    const clean = String(item ?? "").trim().replace(/^models\//, "");
    if (clean && MODEL_ID_RE.test(clean)) {
      out.push(clean);
    }
  }
  return out;
}

export function buildGeminiModelCascade(opts?: {
  mode?: GeminiCallMode;
  hydrogenModel?: string;
  hydrogenModels?: string | readonly string[];
  primaryModel?: string;
  fallbackModel?: string;
  overrideModels?: readonly string[];
}): string[] {
  if (opts?.overrideModels && opts.overrideModels.length > 0) {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of opts.overrideModels) {
      const m = String(raw ?? "").trim().replace(/^models\//, "");
      if (m && MODEL_ID_RE.test(m) && !seen.has(m)) {
        seen.add(m);
        out.push(m);
      }
    }
    return out;
  }

  const configuredHydrogen = parseModelList(opts?.hydrogenModels);

  // Lead with public Gemini 4 Hydrogen, falling back to Gemini 4 Neon and Gemini 3.8 Flash.
  const rawOrder: string[] = [
    opts?.hydrogenModel?.trim() || DEFAULT_HYDROGEN_MODELS[0],
    ...configuredHydrogen,
    ...DEFAULT_HYDROGEN_MODELS,
    opts?.primaryModel?.trim() || DEFAULT_NEON_MODELS[0],
    ...DEFAULT_NEON_MODELS.slice(1),
    opts?.fallbackModel?.trim() || DEFAULT_GEMINI_SAFETY_NET_MODELS[0],
    ...DEFAULT_GEMINI_SAFETY_NET_MODELS,
  ];

  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const raw of rawOrder) {
    const clean = raw.replace(/^models\//, "").trim();
    if (!clean || !MODEL_ID_RE.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    deduped.push(clean);
  }
  return deduped;
}

/**
 * String-aware JSON sanitizer for 3D voxel blueprints:
 *  - Escapes raw literal newlines/tabs/control chars inside JSON strings
 *  - Strips `//` and `/* ... *\/` comments outside strings
 *  - Strips unary `+` on numeric coordinates (`"x0": +4`, `[+2, 7, 9]`)
 *  - Replaces bare `NaN` / `Infinity` literals outside strings with `0`
 *  - Removes trailing commas before `}` or `]`
 */
function repairJsonCandidate(input: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  const len = input.length;

  for (let i = 0; i < len; i++) {
    const ch = input[i];

    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        out += ch;
        inString = false;
        continue;
      }
      const code = ch.charCodeAt(0);
      if (code < 0x20) {
        if (ch === "\n") out += "\\n";
        else if (ch === "\r") out += "\\r";
        else if (ch === "\t") out += "\\t";
        else out += `\\u${code.toString(16).padStart(4, "0")}`;
        continue;
      }
      out += ch;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    // Strip single-line // comments outside strings
    if (ch === "/" && input[i + 1] === "/") {
      i += 2;
      while (i < len && input[i] !== "\n") i++;
      if (i < len) out += "\n";
      continue;
    }

    // Strip /* ... */ block comments outside strings
    if (ch === "/" && input[i + 1] === "*") {
      i += 2;
      while (i < len && !(input[i] === "*" && input[i + 1] === "/")) i++;
      i += 1;
      continue;
    }

    // Strip unary '+' before digits in coordinate values (e.g. `: +4` or `[+2,`)
    if (ch === "+" && i + 1 < len && input[i + 1] >= "0" && input[i + 1] <= "9") {
      const prevNonWs = out.trimEnd().slice(-1);
      if (prevNonWs === ":" || prevNonWs === "[" || prevNonWs === ",") {
        continue;
      }
    }

    out += ch;
  }

  return out
    .replace(/\b(?:-?Infinity|NaN)\b/g, "0")
    .replace(/,\s*([}\]])/g, "$1");
}

function extractBalancedObjectSlices(text: string): string[] {
  const slices: string[] = [];
  const len = text.length;

  for (let start = 0; start < len; start++) {
    if (text[start] !== "{") continue;
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < len; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) {
          slices.push(text.slice(start, i + 1));
          start = i;
          break;
        }
      }
    }
  }

  slices.sort((a, b) => b.length - a.length);
  return slices;
}

export function extractJsonObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  const text = String(raw ?? "").trim();
  const stripped = text.replace(/```(?:json)?\s*/gi, "").replace(/```/g, "").trim();
  const firstStart = stripped.indexOf("{");
  const lastEnd = stripped.lastIndexOf("}");
  if (firstStart === -1 || lastEnd <= firstStart) {
    throw new Error("Model response did not contain a JSON object");
  }

  const candidates: string[] = [stripped.slice(firstStart, lastEnd + 1)];
  for (const balanced of extractBalancedObjectSlices(stripped)) {
    if (!candidates.includes(balanced)) {
      candidates.push(balanced);
    }
  }

  let lastErr: unknown = null;
  for (const slice of candidates) {
    try {
      const parsed = JSON.parse(slice);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch (err) {
      lastErr = err;
    }

    try {
      const repaired = repairJsonCandidate(slice);
      const parsed = JSON.parse(repaired);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error("Failed to parse JSON object from response");
}

interface StreamTimeouts {
  firstChunkTimeoutMs: number;
  idleChunkTimeoutMs: number;
  totalTimeoutMs: number;
}

function getModelStreamTimeouts(model: string, mode: GeminiCallMode): StreamTimeouts {
  if (isHydrogenModel(model)) {
    // Active Gemini 4 Hydrogen family:
    // with `includeThoughts: true`, first SSE thought chunk arrives in ~1.9–2.6s and
    // full 45-op 3D voxel blueprints complete in ~18–45s.
    return {
      firstChunkTimeoutMs: mode === "critic" ? 12_000 : 18_000,
      idleChunkTimeoutMs: 28_000,
      totalTimeoutMs: mode === "critic" ? 40_000 : mode === "director" ? 52_000 : 72_000,
    };
  }
  if (model.startsWith("gemini-4-neon")) {
    return {
      firstChunkTimeoutMs: mode === "critic" ? 14_000 : 22_000,
      idleChunkTimeoutMs: 28_000,
      totalTimeoutMs: mode === "critic" ? 38_000 : mode === "director" ? 48_000 : 62_000,
    };
  }
  return {
    firstChunkTimeoutMs: mode === "critic" ? 12_000 : 16_000,
    idleChunkTimeoutMs: 24_000,
    totalTimeoutMs: mode === "critic" ? 36_000 : mode === "director" ? 46_000 : 52_000,
  };
}

type ThinkingConfigStrategy =
  | { kind: "native_thoughts" }
  | { kind: "budget"; budget: number }
  | { kind: "none" };

interface SseAccumulator {
  nonThoughtText: string;
  allText: string;
  blockReason: string | null;
  streamError: string | null;
  finishReason: string | null;
}

function consumeSseLine(rawLine: string, acc: SseAccumulator): void {
  const line = rawLine.trim();
  if (!line.startsWith("data:")) return;
  const payload = line.slice(5).trim();
  if (!payload || payload === "[DONE]") return;

  let ev: {
    error?: { code?: number; message?: string; status?: string };
    promptFeedback?: { blockReason?: string };
    candidates?: {
      finishReason?: string;
      content?: { parts?: { text?: string; thought?: boolean }[] };
    }[];
  };
  try {
    ev = JSON.parse(payload);
  } catch {
    // Ignore isolated malformed/non-JSON diagnostic SSE frames rather than aborting the stream
    return;
  }

  if (ev.error) {
    acc.streamError = `SSE ${ev.error.code ?? ""} ${ev.error.status ?? ""}: ${ev.error.message ?? "stream error"}`.trim();
    return;
  }
  if (ev.promptFeedback?.blockReason) {
    acc.blockReason = ev.promptFeedback.blockReason;
  }
  const cand = ev.candidates?.[0];
  if (cand?.finishReason) {
    acc.finishReason = cand.finishReason;
  }
  for (const part of cand?.content?.parts ?? []) {
    if (typeof part.text === "string") {
      acc.allText += part.text;
      if (!part.thought) {
        acc.nonThoughtText += part.text;
      }
    }
  }
}

function buildGenerationConfig(opts: {
  temperature?: number;
  maxOutputTokens: number;
  thinking: ThinkingConfigStrategy;
  useJsonMimeType: boolean;
}): Record<string, unknown> {
  const generationConfig: Record<string, unknown> = {
    maxOutputTokens: opts.maxOutputTokens,
  };
  if (typeof opts.temperature === "number") {
    generationConfig.temperature = opts.temperature;
  }
  if (opts.useJsonMimeType) {
    generationConfig.responseMimeType = "application/json";
  }
  if (opts.thinking.kind === "native_thoughts") {
    generationConfig.thinkingConfig = {
      includeThoughts: true,
    };
  } else if (opts.thinking.kind === "budget" && opts.thinking.budget > 0) {
    generationConfig.thinkingConfig = {
      thinkingBudget: opts.thinking.budget,
      includeThoughts: true,
    };
  }
  return generationConfig;
}

type SingleAttemptOutcome =
  | {
      ok: true;
      rawText: string;
      blockReason: string | null;
      finishReason: string | null;
      firstChunkMs: number;
    }
  | {
      ok: false;
      httpStatus?: number;
      errorBody?: string;
      transportDropped?: boolean;
      reason: string;
    };

async function streamSingleModelAttempt(opts: {
  model: string;
  apiKey: string;
  systemPrompt: string;
  userParts: Record<string, unknown>[];
  temperature?: number;
  maxOutputTokens: number;
  thinking: ThinkingConfigStrategy;
  useJsonMimeType: boolean;
  timeouts: StreamTimeouts;
}): Promise<SingleAttemptOutcome> {
  const t0 = Date.now();
  const controller = new AbortController();
  let abortReason = "aborted";

  const totalTimer = setTimeout(() => {
    abortReason = `TotalTimeout(${opts.timeouts.totalTimeoutMs}ms)`;
    controller.abort();
  }, opts.timeouts.totalTimeoutMs);

  let firstChunkTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    abortReason = `FirstByteTimeout(${opts.timeouts.firstChunkTimeoutMs}ms)`;
    controller.abort();
  }, opts.timeouts.firstChunkTimeoutMs);

  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const resetIdleTimer = (): void => {
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      abortReason = `IdleStreamTimeout(${opts.timeouts.idleChunkTimeoutMs}ms)`;
      controller.abort();
    }, opts.timeouts.idleChunkTimeoutMs);
  };

  const clearAllTimers = (): void => {
    clearTimeout(totalTimer);
    if (firstChunkTimer !== null) {
      clearTimeout(firstChunkTimer);
      firstChunkTimer = null;
    }
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  let receivedHttp200 = false;
  try {
    // Security invariant: API key MUST only be sent via x-goog-api-key header, NEVER in URL query parameters
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(opts.model)}:streamGenerateContent?alt=sse`;
    const generationConfig = buildGenerationConfig({
      temperature: opts.temperature,
      maxOutputTokens: opts.maxOutputTokens,
      thinking: opts.thinking,
      useJsonMimeType: opts.useJsonMimeType,
    });

    const res = await fetch(endpoint, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": opts.apiKey,
        "User-Agent": "aistudio-build",
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: opts.systemPrompt }] },
        contents: [{ role: "user", parts: opts.userParts }],
        generationConfig,
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      clearAllTimers();
      return {
        ok: false,
        httpStatus: res.status,
        errorBody: errBody,
        reason: `HTTP ${res.status}: ${redactSecrets(errBody.slice(0, 160), [opts.apiKey])}`,
      };
    }

    receivedHttp200 = true;

    if (!res.body) {
      clearAllTimers();
      return { ok: false, transportDropped: true, reason: "Empty response stream body" };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const acc: SseAccumulator = {
      nonThoughtText: "",
      allText: "",
      blockReason: null,
      streamError: null,
      finishReason: null,
    };

    let firstChunkMs = -1;
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (value && value.byteLength > 0) {
        if (firstChunkMs < 0) {
          firstChunkMs = Date.now() - t0;
          if (firstChunkTimer !== null) {
            clearTimeout(firstChunkTimer);
            firstChunkTimer = null;
          }
        }
        resetIdleTimer();
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          consumeSseLine(line, acc);
          if (acc.streamError) {
            await reader.cancel().catch(() => {});
            clearAllTimers();
            return {
              ok: false,
              reason: redactSecrets(acc.streamError, [opts.apiKey]),
            };
          }
        }
      }
      if (done) break;
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const line of buffer.split(/\r?\n/)) {
        consumeSseLine(line, acc);
      }
    }

    clearAllTimers();

    if (acc.streamError) {
      return { ok: false, reason: redactSecrets(acc.streamError, [opts.apiKey]) };
    }

    const rawText = acc.nonThoughtText.trim() || acc.allText.trim();
    return {
      ok: true,
      rawText,
      blockReason: acc.blockReason,
      finishReason: acc.finishReason,
      firstChunkMs: firstChunkMs >= 0 ? firstChunkMs : Date.now() - t0,
    };
  } catch (err) {
    clearAllTimers();
    const aborted = controller.signal.aborted;
    const msg = aborted ? abortReason : redactSecrets(err, [opts.apiKey]);
    return {
      ok: false,
      transportDropped: !aborted && receivedHttp200,
      reason: msg,
    };
  }
}

/**
 * Non-streaming `:generateContent` fallback for cases where an intermediary/edge proxy drops an
 * HTTP 200 SSE stream mid-transfer (`terminated` / empty stream body).
 */
async function nonStreamSingleModelAttempt(opts: {
  model: string;
  apiKey: string;
  systemPrompt: string;
  userParts: Record<string, unknown>[];
  temperature?: number;
  maxOutputTokens: number;
  thinking: ThinkingConfigStrategy;
  useJsonMimeType: boolean;
  timeoutMs: number;
}): Promise<SingleAttemptOutcome> {
  const t0 = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(opts.model)}:generateContent`;
    const generationConfig = buildGenerationConfig({
      temperature: opts.temperature,
      maxOutputTokens: opts.maxOutputTokens,
      thinking: opts.thinking,
      useJsonMimeType: opts.useJsonMimeType,
    });

    const res = await fetch(endpoint, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": opts.apiKey,
        "User-Agent": "aistudio-build",
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: opts.systemPrompt }] },
        contents: [{ role: "user", parts: opts.userParts }],
        generationConfig,
      }),
    });

    clearTimeout(timer);

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      return {
        ok: false,
        httpStatus: res.status,
        errorBody: errBody,
        reason: `HTTP ${res.status}: ${redactSecrets(errBody.slice(0, 160), [opts.apiKey])}`,
      };
    }

    const payload = (await res.json()) as {
      promptFeedback?: { blockReason?: string };
      candidates?: {
        finishReason?: string;
        content?: { parts?: { text?: string; thought?: boolean }[] };
      }[];
    };

    const cand = payload.candidates?.[0];
    let nonThought = "";
    let allText = "";
    for (const part of cand?.content?.parts ?? []) {
      if (typeof part.text === "string") {
        allText += part.text;
        if (!part.thought) nonThought += part.text;
      }
    }

    return {
      ok: true,
      rawText: nonThought.trim() || allText.trim(),
      blockReason: payload.promptFeedback?.blockReason ?? null,
      finishReason: cand?.finishReason ?? null,
      firstChunkMs: Date.now() - t0,
    };
  } catch (err) {
    clearTimeout(timer);
    const msg = controller.signal.aborted
      ? `NonStreamTimeout(${opts.timeoutMs}ms)`
      : redactSecrets(err, [opts.apiKey]);
    return { ok: false, reason: msg };
  }
}

async function runResilientModelAttempt(opts: {
  model: string;
  mode: GeminiCallMode;
  apiKey: string;
  systemPrompt: string;
  userParts: Record<string, unknown>[];
  temperature: number;
  requestedMaxOutputTokens: number;
  requestedThinkingBudget: number;
  timeouts: StreamTimeouts;
  priorTransportDrops: number;
}): Promise<SingleAttemptOutcome> {
  const hydrogen = isHydrogenModel(opts.model);
  const modernNoBudget = isModernNoBudgetModel(opts.model);
  let maxOutputTokens =
    hydrogen || modernNoBudget
      ? Math.max(opts.requestedMaxOutputTokens, opts.mode === "sculpt" ? 32_768 : 16_384)
      : opts.requestedMaxOutputTokens;

  // Hydrogen, Gemini 4, and Gemini 3.8 models use native thinking without `thinkingBudget`
  // (`thinkingBudget` returns HTTP 400 on `gemini-4-neon` and `gemini-3.8-flash`), and omit
  // deprecated `temperature` on Gemini 4 / 3.8 models.
  let thinking: ThinkingConfigStrategy =
    hydrogen || modernNoBudget
      ? { kind: "native_thoughts" }
      : opts.requestedThinkingBudget > 0
        ? { kind: "budget", budget: opts.requestedThinkingBudget }
        : { kind: "none" };
  let temperature: number | undefined = modernNoBudget ? undefined : opts.temperature;
  let useJsonMimeType = true;

  let res = await streamSingleModelAttempt({
    model: opts.model,
    apiKey: opts.apiKey,
    systemPrompt: opts.systemPrompt,
    userParts: opts.userParts,
    temperature,
    maxOutputTokens,
    thinking,
    useJsonMimeType,
    timeouts: opts.timeouts,
  });

  // Self-healing HTTP 400 parameter compatibility retries on the SAME model (up to 3 quick adjustments)
  for (let compatPass = 0; compatPass < 3 && !res.ok && res.httpStatus === 400 && res.errorBody; compatPass++) {
    const body = res.errorBody;
    let adjusted = false;

    if (thinking.kind !== "none" && /thinking|thought/i.test(body)) {
      thinking = { kind: "none" };
      adjusted = true;
    } else if (temperature !== undefined && /temperature|sampling/i.test(body)) {
      temperature = undefined;
      adjusted = true;
    } else if (maxOutputTokens > 16_384 && /max_?output_?tokens|output.*token|token.*limit/i.test(body)) {
      maxOutputTokens = 16_384;
      adjusted = true;
    } else if (useJsonMimeType && /response_?mime_?type|mime.*type|application\/json/i.test(body)) {
      useJsonMimeType = false;
      adjusted = true;
    }

    if (!adjusted) break;

    res = await streamSingleModelAttempt({
      model: opts.model,
      apiKey: opts.apiKey,
      systemPrompt: opts.systemPrompt,
      userParts: opts.userParts,
      temperature,
      maxOutputTokens,
      thinking,
      useJsonMimeType,
      timeouts: opts.timeouts,
    });
  }

  // If SSE stream body was dropped mid-transfer after HTTP 200 (or multiple SSE transport drops occurred),
  // rescue on the same active Hydrogen model via non-streaming `:generateContent`.
  if (
    !res.ok &&
    res.transportDropped &&
    hydrogen &&
    (res.reason === "Empty response stream body" || opts.priorTransportDrops >= 1)
  ) {
    res = await nonStreamSingleModelAttempt({
      model: opts.model,
      apiKey: opts.apiKey,
      systemPrompt: opts.systemPrompt,
      userParts: opts.userParts,
      temperature,
      maxOutputTokens,
      thinking,
      useJsonMimeType,
      timeoutMs: Math.min(50_000, opts.timeouts.totalTimeoutMs),
    });
  }

  // If a thinking-heavy response hit MAX_TOKENS truncation, retry once with 65,536 token headroom
  if (
    res.ok &&
    (hydrogen || modernNoBudget) &&
    res.finishReason === "MAX_TOKENS" &&
    maxOutputTokens < 65_536
  ) {
    res = await streamSingleModelAttempt({
      model: opts.model,
      apiKey: opts.apiKey,
      systemPrompt: opts.systemPrompt,
      userParts: opts.userParts,
      temperature,
      maxOutputTokens: 65_536,
      thinking,
      useJsonMimeType,
      timeouts: opts.timeouts,
    });
  }

  return res;
}

export async function callGeminiWithFallbacks(opts: {
  apiKey: string;
  mode?: GeminiCallMode;
  hydrogenModel?: string;
  hydrogenModels?: string | readonly string[];
  primaryModel?: string;
  fallbackModel?: string;
  overrideModels?: readonly string[];
  systemPrompt: string;
  userText: string;
  imageBase64?: string;
  imageMimeType?: string;
  extraImages?: { mimeType: string; data: string }[];
  temperature?: number;
  thinkingBudget?: number;
  maxOutputTokens?: number;
  maxCascadeMs?: number;
  validateJson?: (json: Record<string, unknown>) => string | null;
}): Promise<{
  json: Record<string, unknown>;
  modelUsed: string;
  attempts: GeminiAttemptRecord[];
}> {
  const mode: GeminiCallMode = opts.mode ?? "sculpt";
  const baseCascade = buildGeminiModelCascade({
    mode,
    hydrogenModel: opts.hydrogenModel,
    hydrogenModels: opts.hydrogenModels,
    primaryModel: opts.primaryModel,
    fallbackModel: opts.fallbackModel,
    overrideModels: opts.overrideModels,
  });

  const now = Date.now();
  let models: string[];
  if (opts.overrideModels && opts.overrideModels.length > 0) {
    models = [...baseCascade];
  } else {
    const hydrogenTier = baseCascade.filter((m) => isHydrogenModel(m));
    const safetyNetTier = baseCascade.filter((m) => !isHydrogenModel(m));
    models = [
      ...orderTierByHealth(hydrogenTier, now),
      ...orderTierByHealth(safetyNetTier, now),
    ];
  }

  const userParts: Record<string, unknown>[] = [];
  if (opts.imageBase64 && opts.imageMimeType) {
    userParts.push({
      inlineData: {
        mimeType: opts.imageMimeType,
        data: opts.imageBase64,
      },
    });
  }
  if (Array.isArray(opts.extraImages)) {
    for (const img of opts.extraImages) {
      if (img?.data && img?.mimeType) {
        userParts.push({
          inlineData: {
            mimeType: img.mimeType,
            data: img.data,
          },
        });
      }
    }
  }
  userParts.push({ text: opts.userText });

  const cascadeStart = Date.now();
  const maxCascadeMs =
    opts.maxCascadeMs ??
    (mode === "critic" ? 55_000 : mode === "director" ? 75_000 : 145_000);

  const attempts: GeminiAttemptRecord[] = [];
  const attemptedSet = new Set<string>();
  let priorTransportDrops = 0;

  for (let idx = 0; idx < models.length; idx++) {
    const model = models[idx];
    if (attemptedSet.has(model)) continue;

    const elapsedTotal = Date.now() - cascadeStart;
    if (idx > 0 && elapsedTotal >= maxCascadeMs) {
      break;
    }

    attemptedSet.add(model);
    const attemptStart = Date.now();
    const timeouts = getModelStreamTimeouts(model, mode);
    const desiredThinking = opts.thinkingBudget ?? (mode === "critic" ? 512 : 1024);

    const res = await runResilientModelAttempt({
      model,
      mode,
      apiKey: opts.apiKey,
      systemPrompt: opts.systemPrompt,
      userParts,
      temperature: opts.temperature ?? 0.42,
      requestedMaxOutputTokens: opts.maxOutputTokens ?? 12_288,
      requestedThinkingBudget: desiredThinking,
      timeouts,
      priorTransportDrops,
    });

    const attemptMs = Math.max(1, Date.now() - attemptStart);

    if (!res.ok) {
      if (res.transportDropped) priorTransportDrops++;
      recordModelFailure(model, res.httpStatus, res.reason);
      attempts.push({
        model,
        ok: false,
        ms: attemptMs,
        reason: res.reason,
      });

      // If the API key itself is rejected as invalid, abort cascade immediately rather than stalling across 25 more models
      if (res.reason && /API_KEY_INVALID|API key not valid|key not found|invalid api key/i.test(res.reason)) {
        break;
      }

      // Short jittered pause on 429 / 503 spikes to desynchronize burst retries
      if (
        (res.httpStatus === 429 || res.httpStatus === 503) &&
        Date.now() - cascadeStart + 450 < maxCascadeMs
      ) {
        const jitterMs = 160 + Math.floor(Math.random() * 200);
        await new Promise((r) => setTimeout(r, jitterMs));
      }
      continue;
    }

    if (
      !res.rawText &&
      res.blockReason &&
      /^(SAFETY|PROHIBITED_CONTENT|BLOCKLIST|IMAGE_SAFETY)$/i.test(res.blockReason) &&
      mode === "sculpt"
    ) {
      recordModelSuccess(model);
      attempts.push({
        model,
        ok: true,
        ms: attemptMs,
        firstChunkMs: res.firstChunkMs,
      });
      return {
        json: {
          safe: false,
          safeReason:
            "That creation doesn't fit our family-friendly shared meadow — please try something else.",
        },
        modelUsed: model,
        attempts,
      };
    }

    try {
      const json = extractJsonObject(res.rawText);

      if (opts.validateJson) {
        let validationErr: string | null = null;
        try {
          validationErr = opts.validateJson(json);
        } catch (vErr) {
          validationErr = redactSecrets(vErr, [opts.apiKey]).slice(0, 90);
        }
        if (validationErr) {
          const reason = `Blueprint validation failed: ${validationErr}`;
          recordModelFailure(model, undefined, reason);
          attempts.push({
            model,
            ok: false,
            ms: attemptMs,
            firstChunkMs: res.firstChunkMs,
            reason,
          });
          continue;
        }
      }

      recordModelSuccess(model);
      attempts.push({
        model,
        ok: true,
        ms: attemptMs,
        firstChunkMs: res.firstChunkMs,
      });

      if (attempts.length > 1) {
        const failedSummary = attempts
          .slice(0, -1)
          .map((a) => `${a.model}(${a.reason ?? "err"},${a.ms}ms)`)
          .join(" -> ");
        safeLogWarn(
          "gemini_model_fallback",
          `[${mode}] Rescued by ${model} (${attemptMs}ms) after: ${failedSummary}`,
          [opts.apiKey],
        );
      }

      return { json, modelUsed: model, attempts };
    } catch (parseErr) {
      const parseReason = `JSON parse error (${res.finishReason ?? "incomplete_stream"}): ${redactSecrets(parseErr, [opts.apiKey]).slice(0, 90)}`;
      if (!res.finishReason) priorTransportDrops++;
      recordModelFailure(model, undefined, parseReason);
      attempts.push({
        model,
        ok: false,
        ms: attemptMs,
        firstChunkMs: res.firstChunkMs,
        reason: parseReason,
      });
    }
  }

  const trace = attempts
    .map((a) => `${a.model}: ${a.reason ?? "failed"} (${a.ms}ms)`)
    .join(" | ");
  throw new Error(
    redactSecrets(
      `All ${attempts.length}/${models.length} Hydrogen/Gemini cascade models failed [${mode}]: ${trace}`,
      [opts.apiKey],
    ),
  );
}
