# AI providers — hybrid server + BYOK

**Status:** Shipped (2026-08). This doc is the design record, not a build queue.

Hybrid OpenRouter + OpenCode + BYOK, streaming, and per-room model prefs are in
`lib/ai-providers.ts`, `lib/ai-keys.ts`, `ChatModelPicker`, and `POST /api/chat`.

## Original problem (solved)

`/api/chat` used to be a single non-streaming OpenRouter proxy with one server
key and a hardcoded two-model list. We wanted:

1. **Hybrid access:** VimTex's own (server) OpenRouter key serves cheap/free
   models for everyone; power users can **bring their own key (BYOK)** to
   unlock heavier models — with zero account or billing required.
2. **Many providers later:** the layer should not be OpenRouter-shaped forever;
   native providers (OpenAI, Anthropic, Gemini, Groq, local Ollama) should be
   config, not new code.
3. **Streaming + cancel** (M3) will build on the same layer.

## Design

### Provider layer

Adopt the **Vercel AI SDK** (`ai`) as the unified interface with per-provider
packages. OpenRouter is supported via `@openrouter/ai-sdk-provider`. This gives
`generateText` today and `streamText` tomorrow without changing call sites.

### Registry (`lib/ai-providers.ts`)

```ts
type AiProviderId = "openrouter" | "opencode" | "byok-openrouter";

type AiProvider = {
  id: AiProviderId;
  label: string;
  keySource: "server" | "user";
  backend: "openrouter" | "opencode";
  models: AiModel[];
};
```

- `openrouter` — free OpenRouter `:free` models via `OPENROUTER_API_KEY`.
- `opencode` — free [OpenCode Zen](https://opencode.ai/docs/zen/) models via `OPENCODE_API_KEY` (or a browser OpenCode key).
- `byok-openrouter` — heavier OpenRouter models; requires a user key in the picker.

Default: `google/gemma-4-31b-it:free` (OpenRouter). Free models get withdrawn: when one goes, remove it from `lib/ai-providers.ts` and saved choices of it fall back to the default.

### Key resolution (server)

`POST /api/chat` body gains:

```ts
{ instruction, document, model?: string, apiKey?: string }
```

The provider/backend is **derived from `model`**:

- Prefer the **browser key** when present (same backend), so BYOK meters usage and
  avoids burning the shared free-tier rate limit.
- Else fall back to `OPENROUTER_API_KEY` / `OPENCODE_API_KEY` for free registry models.
- BYOK-only models still require a browser OpenRouter key.

Keys are never cross-wired between backends. Responses include `keySource`
(`user` | `server`). Optional `usage` token counts are attached when the
provider reports them (shared key or BYOK). Missing/failed usage is omitted —
never fails the reply.

### Payload ceilings (#60)

Chat route accepts larger notes (≈512 KiB body, ≈280k document budget). Soft
history windows were raised; providers may still enforce their own rate limits.

### Model validation

- Registry models validated as today (`isAiModelId`).
- `byok-openrouter` additionally allows a **custom model slug** passed through
  (regex `^[a-zA-Z0-9/._:-]{1,64}$`) so power users can hit any OpenRouter
  model without a registry update.

### Key storage (client, `lib/ai-keys.ts`)

- `localStorage` key `vimtex:ai:openrouterKey`.
- Loaded lazily when sending a chat; sent per-request; never rendered.
- **Security rules:** no third-party scripts (strict CSP), keys never in URLs,
  never in server logs, never in Yjs shared state.

### UI

- `ChatModelPicker`: group models by provider; a "Bring your own key…" row
  reveals an input to save/clear the key; BYOK models disabled until a key is
  saved.
- Selection stays a single model id (see key resolution above); the provider is
  derived from it, so chat payloads are unchanged from the current
  `{ instruction, document, model }` plus `apiKey`.

## Build order

1. RFC (this doc) ✅
2. Backend: deps + registry + `/api/chat` refactor ✅
3. Client: `ai-keys.ts`, model picker grouping, chat payloads ✅
4. E2E + PR ✅
5. Streaming + cancel (#29) ✅
6. AI diff accept/reject (#27) ✅

**Not next:** native (non-OpenRouter) providers, server-side key storage, quotas. Those wait for M5 / explicit issues.

## Non-goals (now)

- Server-side key storage / accounts (wait for M5 and retention proof).
- Native (non-OpenRouter) providers — enabled by the AI SDK later, config-only.
- Per-user quotas / metering on the server key.

## Own keys (Dec 2026)

People can add a key for OpenRouter, OpenCode, Gemini or Groq in the model
picker. It stays in their browser and goes with each request; the server sends
it only to the fixed address of that service (`lib/ai-backend.ts`). Gemini and
Groq model ids carry the service's name (`groq:openai/gpt-oss-20b`), so a key
can't end up at another service. **Test** asks one tiny question with that key
(`/api/chat/test`) and sends nothing from the note.
