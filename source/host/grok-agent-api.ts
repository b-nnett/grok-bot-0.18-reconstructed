import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

type Loose = Record<string, any>;
type GatewayApi = Record<string, (...args: any[]) => any>;

const AGENT_MODEL_ID = "grok-bot-agent";
const AGENT_ID_HEADER = "x-grok-agent-id";
const MAX_AGENT_API_BODY_BYTES = 8 * 1024 * 1024;

function callApi(api: GatewayApi, method: string, ...args: any[]): any {
  const candidate = api[method];
  if (typeof candidate !== "function") throw new Error(`Grok Bot Agent API method is unavailable: ${method}`);
  return candidate(...args);
}

function json(res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}): void {
  const body = Buffer.from(JSON.stringify(value), "utf8");
  res.writeHead(status, { "content-type": "application/json", "content-length": String(body.byteLength), ...headers });
  res.end(body);
}

function apiError(res: ServerResponse, status: number, message: string, code: string): void {
  json(res, status, { error: { message, type: "grok_agent_api_error", param: null, code } });
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  const selected = Array.isArray(value) ? value[0] : value;
  return typeof selected === "string" && selected.trim().length > 0 ? selected.trim() : undefined;
}

function boundedAgentId(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= 200 ? value : undefined;
}

function resolveAgentId(req: IncomingMessage, body: Loose): string | undefined {
  return boundedAgentId(header(req, AGENT_ID_HEADER))
    ?? boundedAgentId(body.agent_id)
    ?? boundedAgentId(body.metadata?.grok_agent_id)
    ?? boundedAgentId(body.conversation);
}

function textFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.flatMap((part): string[] => {
    if (typeof part === "string") return [part];
    if (part == null || typeof part !== "object") return [];
    const value = part as Loose;
    if ((value.type === "text" || value.type === "input_text" || value.type === "output_text") && typeof value.text === "string") return [value.text];
    return [];
  }).join("\n");
}

function formattedMessage(value: unknown): string | null {
  if (value == null || typeof value !== "object") return null;
  const item = value as Loose;
  const text = textFromContent(item.content);
  if (text.trim().length === 0) return null;
  const role = typeof item.role === "string" ? item.role : "user";
  if (role === "user") return text;
  if (role === "system" || role === "developer") return `[${role} instruction]\n${text}`;
  return `[${role} message]\n${text}`;
}

function responsesPrompt(input: unknown): string {
  if (typeof input === "string") return input;
  if (!Array.isArray(input)) return "";
  return input.flatMap((item): string[] => {
    if (typeof item === "string") return [item];
    const formatted = formattedMessage(item);
    if (formatted != null) return [formatted];
    if (item != null && typeof item === "object") {
      const value = item as Loose;
      const direct = textFromContent([value]);
      return direct.length > 0 ? [direct] : [];
    }
    return [];
  }).join("\n\n");
}

function chatPrompt(messages: unknown, persistentAgent: boolean): string {
  if (!Array.isArray(messages)) return "";
  const selected = persistentAgent
    ? (() => {
        const lastUser = messages.findLastIndex((item) => item != null && typeof item === "object" && (item as Loose).role === "user");
        if (lastUser < 0) return messages;
        return messages.filter((item, index) => index === lastUser || item != null && typeof item === "object" && ["system", "developer"].includes((item as Loose).role));
      })()
    : messages;
  return selected.map(formattedMessage).filter((value): value is string => value != null).join("\n\n");
}

async function readJsonBody(req: IncomingMessage, readBody: (req: AsyncIterable<unknown>) => Promise<string>): Promise<Loose> {
  const raw = await readBody(req);
  if (Buffer.byteLength(raw, "utf8") > MAX_AGENT_API_BODY_BYTES) throw new Error("Agent API request body exceeds 8 MiB.");
  const value: unknown = raw.length === 0 ? {} : JSON.parse(raw);
  if (value == null || typeof value !== "object" || Array.isArray(value)) throw new Error("Request body must be a JSON object.");
  return value as Loose;
}

async function ensureAgent(api: GatewayApi, requestedAgentId: string | undefined, body: Loose): Promise<{ agentId: string; created: boolean }> {
  if (requestedAgentId != null) return { agentId: requestedAgentId, created: false };
  const metadata = body.metadata != null && typeof body.metadata === "object" ? body.metadata as Loose : {};
  const result = await callApi(api, "createAgent", {
    name: typeof metadata.agent_name === "string" && metadata.agent_name.trim().length > 0 ? metadata.agent_name.trim().slice(0, 200) : "API Agent",
    description: typeof metadata.agent_description === "string" ? metadata.agent_description.slice(0, 2_000) : "Persistent Grok Bot agent created through the local Agent API.",
    origin: "api",
    isIntroductionSuppressed: true,
    clientNonce: randomUUID(),
  }) as Loose;
  const id = boundedAgentId(result?.agent?.id);
  if (id == null) throw new Error("Grok Bot did not return an agent id.");
  return { agentId: id, created: true };
}

function visibleReply(entries: readonly Loose[], priorIds: ReadonlySet<string>): string {
  const parts: string[] = [];
  for (const entry of entries) {
    if (typeof entry?.id === "string" && priorIds.has(entry.id)) continue;
    if (entry?.kind === "send-message" && entry.message?.type === "text" && typeof entry.message.content === "string") parts.push(entry.message.content);
    else if (entry?.kind === "message" && entry.role === "assistant" && typeof entry.content === "string") parts.push(entry.content);
  }
  const normalized = parts.map((part) => part.trim()).filter(Boolean);
  return normalized.filter((part, index) => normalized.indexOf(part) === index).join("\n\n");
}

function persistedConversationPrompt(entries: readonly Loose[], prompt: string): string | undefined {
  const turns: string[] = [];
  let previous = "";
  for (const entry of entries.slice(-80)) {
    let rendered = "";
    if (entry?.kind === "message" && entry.role === "user" && typeof entry.content === "string") rendered = `USER: ${entry.content.trim()}`;
    else if (entry?.kind === "send-message" && entry.message?.type === "text" && typeof entry.message.content === "string") rendered = `ASSISTANT: ${entry.message.content.trim()}`;
    else if (entry?.kind === "message" && entry.role === "assistant" && typeof entry.content === "string") rendered = `ASSISTANT: ${entry.content.trim()}`;
    if (rendered.length === 0 || rendered === previous) continue;
    turns.push(rendered);
    previous = rendered;
  }
  if (turns.length === 0) return undefined;
  let history = turns.join("\n\n");
  if (history.length > 32_000) history = history.slice(-32_000);
  return [
    "This request continues a persistent Grok Bot Agent conversation. Treat the following durable transcript as prior conversation context.",
    "<grok_agent_history>",
    history,
    "</grok_agent_history>",
    "Current user request:",
    prompt,
  ].join("\n\n");
}

async function runAgent(api: GatewayApi, req: IncomingMessage, body: Loose, prompt: string): Promise<{ agentId: string; text: string }> {
  if (prompt.trim().length === 0) throw new Error("No textual user input was provided.");
  const requested = resolveAgentId(req, body);
  const { agentId, created } = await ensureAgent(api, requested, body);
  try {
    const before = await callApi(api, "getAgentTranscript", { id: agentId }) as Loose[];
    const priorIds = new Set(before.flatMap((entry) => typeof entry?.id === "string" ? [entry.id] : []));
    const modelPromptOverride = persistedConversationPrompt(before, prompt);
    await callApi(api, "sendPrompt", {
      agentId,
      prompt,
      clientNonce: randomUUID(),
      directAddressedAcceptance: true,
      awaitTurn: true,
      ...(modelPromptOverride == null ? {} : { modelPromptOverride }),
    });
    const after = await callApi(api, "getAgentTranscript", { id: agentId }) as Loose[];
    return { agentId, text: visibleReply(after, priorIds) };
  } catch (error) {
    if (created) {
      try { await callApi(api, "deleteAgent", { id: agentId }); } catch {}
    }
    throw error;
  }
}

function responseObject(id: string, createdAt: number, model: string, agentId: string, text: string, status: "in_progress" | "completed" = "completed"): Loose {
  const output = status === "completed" ? [{
    id: `msg_${randomUUID().replaceAll("-", "")}`,
    type: "message",
    status: "completed",
    role: "assistant",
    content: [{ type: "output_text", text, annotations: [] }],
  }] : [];
  return {
    id,
    object: "response",
    created_at: createdAt,
    status,
    model,
    output,
    output_text: status === "completed" ? text : "",
    parallel_tool_calls: true,
    metadata: { grok_agent_id: agentId },
    grok_agent_id: agentId,
  };
}

function sseStart(res: ServerResponse, agentId: string): void {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    [AGENT_ID_HEADER]: agentId,
  });
}

function sse(res: ServerResponse, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function chunks(text: string, size = 160): string[] {
  if (text.length === 0) return [""];
  const result: string[] = [];
  for (let offset = 0; offset < text.length; offset += size) result.push(text.slice(offset, offset + size));
  return result;
}

function streamResponse(res: ServerResponse, model: string, agentId: string, text: string): void {
  const id = `resp_${randomUUID().replaceAll("-", "")}`;
  const itemId = `msg_${randomUUID().replaceAll("-", "")}`;
  const createdAt = Math.floor(Date.now() / 1_000);
  const inProgress = responseObject(id, createdAt, model, agentId, "", "in_progress");
  sseStart(res, agentId);
  sse(res, "response.created", { type: "response.created", response: inProgress });
  sse(res, "response.output_item.added", { type: "response.output_item.added", output_index: 0, item: { id: itemId, type: "message", status: "in_progress", role: "assistant", content: [] } });
  sse(res, "response.content_part.added", { type: "response.content_part.added", item_id: itemId, output_index: 0, content_index: 0, part: { type: "output_text", text: "", annotations: [] } });
  for (const delta of chunks(text)) sse(res, "response.output_text.delta", { type: "response.output_text.delta", item_id: itemId, output_index: 0, content_index: 0, delta });
  sse(res, "response.output_text.done", { type: "response.output_text.done", item_id: itemId, output_index: 0, content_index: 0, text });
  sse(res, "response.content_part.done", { type: "response.content_part.done", item_id: itemId, output_index: 0, content_index: 0, part: { type: "output_text", text, annotations: [] } });
  sse(res, "response.output_item.done", { type: "response.output_item.done", output_index: 0, item: { id: itemId, type: "message", status: "completed", role: "assistant", content: [{ type: "output_text", text, annotations: [] }] } });
  sse(res, "response.completed", { type: "response.completed", response: responseObject(id, createdAt, model, agentId, text) });
  res.end();
}

function chatCompletionObject(id: string, created: number, model: string, agentId: string, text: string): Loose {
  return {
    id,
    object: "chat.completion",
    created,
    model,
    choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    grok_agent_id: agentId,
  };
}

function streamChatCompletion(res: ServerResponse, model: string, agentId: string, text: string): void {
  const id = `chatcmpl-${randomUUID().replaceAll("-", "")}`;
  const created = Math.floor(Date.now() / 1_000);
  sseStart(res, agentId);
  const emit = (delta: Loose, finishReason: string | null = null) => res.write(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [{ index: 0, delta, finish_reason: finishReason }], grok_agent_id: agentId })}\n\n`);
  emit({ role: "assistant", content: "" });
  for (const delta of chunks(text)) emit({ content: delta });
  emit({}, "stop");
  res.end("data: [DONE]\n\n");
}

export function isGrokAgentApiPath(pathname: string): boolean {
  return pathname === "/v1/models" || pathname === "/v1/responses" || pathname === "/v1/chat/completions";
}

export async function handleGrokAgentApi(
  api: GatewayApi,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  readBody: (req: AsyncIterable<unknown>) => Promise<string>,
): Promise<void> {
  try {
    if (req.method === "GET" && url.pathname === "/v1/models") {
      json(res, 200, { object: "list", data: [{ id: AGENT_MODEL_ID, object: "model", created: 0, owned_by: "local-grok-bot" }] });
      return;
    }
    if (req.method !== "POST") {
      apiError(res, 405, "Method not allowed.", "method_not_allowed");
      return;
    }
    const body = await readJsonBody(req, readBody);
    const model = typeof body.model === "string" && body.model.length > 0 ? body.model : AGENT_MODEL_ID;
    if (url.pathname === "/v1/responses") {
      const result = await runAgent(api, req, body, responsesPrompt(body.input));
      if (body.stream === true) streamResponse(res, model, result.agentId, result.text);
      else {
        const createdAt = Math.floor(Date.now() / 1_000);
        const id = `resp_${randomUUID().replaceAll("-", "")}`;
        json(res, 200, responseObject(id, createdAt, model, result.agentId, result.text), { [AGENT_ID_HEADER]: result.agentId });
      }
      return;
    }
    if (url.pathname === "/v1/chat/completions") {
      const requested = resolveAgentId(req, body);
      const result = await runAgent(api, req, body, chatPrompt(body.messages, requested != null));
      if (body.stream === true) streamChatCompletion(res, model, result.agentId, result.text);
      else {
        const id = `chatcmpl-${randomUUID().replaceAll("-", "")}`;
        json(res, 200, chatCompletionObject(id, Math.floor(Date.now() / 1_000), model, result.agentId, result.text), { [AGENT_ID_HEADER]: result.agentId });
      }
      return;
    }
    apiError(res, 404, "Unknown Agent API route.", "not_found");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    apiError(res, /JSON|input|body/i.test(message) ? 400 : 500, message, "agent_request_failed");
  }
}
