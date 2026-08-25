# Agent swarm launch — validated methods (2026-08-25)

Validated recipes for running headless analysis agents on this machine, backed by the
CCS proxy (`cli-proxy-api` on the orchestrator VPS, exposed at
`https://endpoint.astree.online:8443`). Prefer **codex + gpt-5.6-luna**: zero Claude
quota usage, no turn cap.

## 1. Codex agents via CCS (preferred)

Isolated `CODEX_HOME` (never touch `~/.codex`):

```toml
# $SWARM/codex-home/config.toml
model = "gpt-5.6-luna"
model_provider = "ccs"

[model_providers.ccs]
name = "ccs"
base_url = "https://endpoint.astree.online:8443/v1"
env_key = "CCS_API_KEY"
wire_api = "responses"   # "chat" is REJECTED by codex CLI >= current; proxy speaks Responses
```

Run (read-only analysis, unlimited turns):

```sh
CODEX_HOME=$SWARM/codex-home CCS_API_KEY=<key> \
  codex exec --ephemeral --skip-git-repo-check -s read-only -C <repo> - \
  < prompt.txt > report.md 2> err.log
```

- API key: read from the VM (`docker exec grok-bot-local-vm ... box-secrets.json`) or the
  VPS config.yaml. Never echo it.
- Smoke test first: `... - <<< "Reply with exactly: OK"`.

## 2. Claude CLI agents via CCS (fallback)

```sh
ANTHROPIC_BASE_URL=https://endpoint.astree.online:8443 \
ANTHROPIC_AUTH_TOKEN=<key> \
ANTHROPIC_SMALL_FAST_MODEL=gpt-5.6-luna \        # pin! else aux calls (titles) hit other models
ANTHROPIC_DEFAULT_HAIKU_MODEL=gpt-5.6-luna \
CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
CLAUDE_CODE_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT=1 \
claude -p --model gpt-5.6-luna --allowedTools 'Read,Grep,Glob' --max-turns 80
```

## 3. Detachment (critical)

The shell tool kills the whole process group on timeout. `nohup` alone does NOT survive.
`wait` in a launcher blocks until agents finish → tool timeout → group kill.

Survivable launcher = Python double-fork + setsid + explicit fd dup2:

```python
pid = os.fork()
if pid == 0:
    os.setsid()
    if os.fork() == 0:
        os.chdir(repo)
        fin = open(prompt, "rb"); fout = open(report, "wb"); ferr = open(err, "wb")
        os.dup2(fin.fileno(), 0); os.dup2(fout.fileno(), 1); os.dup2(ferr.fileno(), 2)
        os.execve(binary, argv, env)
    os._exit(0)
os.waitpid(pid, 0)
```

## 4. Fleet context

- **Codex Orchestrator** (VPS `orchestrator`, `/opt/codex-orchestrator`, docker stack
  `codex-orchestrator-*`): fleet auth/config sync for `cdx` (Codex) and `clx` (Claude),
  one `cxx` wrapper. Also exposes OpenAI-compatible `/v1/` and Anthropic-compatible
  `/anthropic/v1/` passthrough APIs with revocable `sk-coco-` keys — alternative agent
  backend. Memory scopes: host `memory_*`, project `project_memory_*`, fleet
  `shared_memory_*` (`shared://`), canonical via MCP.
- **CPAMC** (Cli-Proxy-API Management Center): WebUI at
  `http://endpoint.astree.online:8317/management.html` (management key ≠ proxy api-keys;
  `remote-management.allow-remote: true` is set). Use it to edit model aliases /
  OAuth / quota instead of hand-editing `~/.ccs/cliproxy/config.yaml` (CCS regenerates
  that file; manual edits can be overwritten — prefer `ccs doctor` or the UI).
- Proxy models include: gpt-5.6-luna / -sol / -terra, claude-opus-4.x family,
  ox-alpha (alias of stealth/ox-alpha via OpenRouter shared pool — can 429).
