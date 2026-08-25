# Local Grok Bot Agent API

The reconstructed app exposes its full persistent Agent runtime through an
OpenAI-compatible loopback API. Requests use the configured Grok Bot inference
provider while retaining Grok Bot agents, durable transcripts, tools, browser,
computer use, memory, and the Docker workspace.

## Endpoint and authentication

- Base URL: `http://127.0.0.1:1340/v1`
- Model ID: `grok-bot-agent`
- Authentication: the local gateway Bearer token in
  `~/.grokbot/local-docker-vm.json`

The server is published only on `127.0.0.1`. Do not expose port 1340 to another
machine or commit the gateway token.

```bash
export GROK_AGENT_API_KEY="$(node -p \
  'JSON.parse(require("fs").readFileSync(process.env.HOME + "/.grokbot/local-docker-vm.json", "utf8")).token')"
export GROK_AGENT_BASE_URL="http://127.0.0.1:1340/v1"
```

## Responses API

Create a new persistent Agent:

```bash
curl "$GROK_AGENT_BASE_URL/responses" \
  -H "Authorization: Bearer $GROK_AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "grok-bot-agent",
    "input": "Inspect the workspace and explain what this project does.",
    "metadata": {"agent_name": "Workspace API agent"}
  }'
```

The response contains the persistent ID in all of these locations:

- response header `x-grok-agent-id`
- response field `grok_agent_id`
- `metadata.grok_agent_id`

Continue the same Agent:

```bash
curl "$GROK_AGENT_BASE_URL/responses" \
  -H "Authorization: Bearer $GROK_AGENT_API_KEY" \
  -H "x-grok-agent-id: YOUR_AGENT_ID" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "grok-bot-agent",
    "input": "Continue from the previous result and run the tests."
  }'
```

The Agent's durable transcript is restored across API calls and Docker
container replacement. The original user input remains clean in the transcript;
prior history is injected only into the internal model prompt.

## Chat Completions and SSE

```bash
curl -N "$GROK_AGENT_BASE_URL/chat/completions" \
  -H "Authorization: Bearer $GROK_AGENT_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "grok-bot-agent",
    "stream": true,
    "messages": [{"role": "user", "content": "Check git status."}]
  }'
```

For an existing Agent, pass `x-grok-agent-id`. When that header is present, the
adapter sends only the newest user message plus current system/developer
instructions; it does not replay an OpenAI client's complete message array on
top of the Agent's already-persisted transcript.

The SSE shape is OpenAI-compatible. In this initial implementation Agent work
finishes before text chunks are emitted, so the HTTP request stays open during
tool execution but does not yet expose live intermediate tool events.

## Supported routes

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/v1/models` | Advertise `grok-bot-agent` |
| `POST` | `/v1/responses` | Run or continue a persistent full Agent |
| `POST` | `/v1/chat/completions` | Chat Completions compatibility |

The internal authenticated Grok Bot gateway remains available at `/api/*`,
including `createAgent`, `sendPrompt`, transcripts, memories, automations,
workflows, MCP, and box operations. Those routes use Grok Bot's native RPC
schemas rather than OpenAI schemas.

## Current compatibility boundaries

- Text input is supported. OpenAI `input_image` and hosted-file identifiers are
  not translated yet; use paths already available inside the Grok Bot workspace
  through the Agent's tools.
- OpenAI usage fields are not a billing authority. Provider usage remains in
  Grok Bot Router settings.
- API requests can wait for the complete Agent turn, including tool calls.
  Request cancellation does not yet stop an already-running Agent turn.
- Local permission cards and interactive widgets remain Grok Bot UI concepts.
  Configure a non-interactive local tool permission policy for unattended API
  clients.
