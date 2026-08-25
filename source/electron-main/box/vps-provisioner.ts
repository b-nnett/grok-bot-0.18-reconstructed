import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const VPS_BOX_IMAGE = "public.ecr.aws/k0i0n2g5/cursorenvironments/universal:sand-box-latest";
export const VPS_CONTAINER_NAME = "grok-bot-vps-box";
export const VPS_GATEWAY_PORT = 1340;
export const VPS_OWNER_LABEL = "com.grok-bot.vps=1";

const DEFAULT_READY_TIMEOUT_MS = 180_000;
const REMOTE_RUNTIME_DIR = "/tmp/grok-bot-vps";
const REMOTE_RUNTIME_PATH = `${REMOTE_RUNTIME_DIR}/host-main.cjs`;

export interface VpsCredentials {
  readonly host: string;
  readonly port?: number;
  readonly user: string;
  readonly password?: string;
  readonly privateKeyPath?: string;
  /** Mainly useful for tests and for installations where the packaged runtime is elsewhere. */
  readonly hostMainPath?: string;
  readonly readyTimeoutMs?: number;
}

export interface VpsGatewayConnection {
  readonly gatewayUrl: string;
  readonly token: string;
}

export interface ProcessResult {
  readonly ok: boolean;
  readonly output: string;
}

export type ProcessRunner = (program: string, args: readonly string[], environment?: NodeJS.ProcessEnv) => Promise<ProcessResult>;

function runProcess(program: string, args: readonly string[], environment?: NodeJS.ProcessEnv): Promise<ProcessResult> {
  return new Promise((finish) => {
    const child = spawn(program, [...args], { stdio: ["ignore", "pipe", "pipe"], env: environment });
    let output = "";
    const append = (chunk: Buffer): void => {
      output += chunk.toString();
      if (output.length > 200_000) output = output.slice(-200_000);
    };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    child.once("error", (error) => finish({ ok: false, output: `${output}\n${error.message}`.trim() }));
    child.once("close", (code) => finish({ ok: code === 0, output: output.trim() }));
  });
}

function validateCredentials(config: VpsCredentials): void {
  if (!config.host.trim() || !config.user.trim()) throw new Error("VPS SSH host and user are required.");
  if (config.port != null && (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535)) throw new Error("VPS SSH port must be between 1 and 65535.");
  if (config.password == null && config.privateKeyPath == null) throw new Error("VPS SSH requires a password or private key path.");
  if (config.password != null && config.privateKeyPath != null) throw new Error("VPS SSH accepts either a password or private key path, not both.");
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function sshTarget(config: VpsCredentials): string {
  const host = config.host.includes(":") && !config.host.startsWith("[") ? `[${config.host}]` : config.host;
  return `${config.user}@${host}`;
}

/** Builds non-interactive SSH arguments; credentials are deliberately never included in them. */
export function buildSshArgs(config: VpsCredentials, command: string): string[] {
  validateCredentials(config);
  const args = ["-o", `BatchMode=${config.password == null ? "yes" : "no"}`, "-o", "StrictHostKeyChecking=accept-new", "-p", String(config.port ?? 22)];
  if (config.password != null) args.push("-o", "PasswordAuthentication=yes");
  if (config.privateKeyPath != null) args.push("-i", config.privateKeyPath);
  return [...args, sshTarget(config), command];
}

export function buildScpArgs(config: VpsCredentials, localPath: string, remotePath: string): string[] {
  validateCredentials(config);
  const args = ["-o", `BatchMode=${config.password == null ? "yes" : "no"}`, "-o", "StrictHostKeyChecking=accept-new", "-P", String(config.port ?? 22)];
  if (config.password != null) args.push("-o", "PasswordAuthentication=yes");
  if (config.privateKeyPath != null) args.push("-i", config.privateKeyPath);
  return [...args, localPath, `${sshTarget(config)}:${remotePath}`];
}

async function runWithPassword(config: VpsCredentials, program: string, args: readonly string[], runner: ProcessRunner): Promise<ProcessResult> {
  if (config.password == null) return await runner(program, args);
  const directory = await mkdtemp(join(tmpdir(), "grok-bot-ssh-"));
  const askpass = join(directory, "askpass.sh");
  try {
    await writeFile(askpass, "#!/bin/sh\nprintf '%s\\n' \"$GROK_BOT_SSH_PASSWORD\"\n", { mode: 0o700 });
    await chmod(askpass, 0o700);
    return await runner(program, args, { ...process.env, DISPLAY: process.env.DISPLAY ?? "grok-bot", SSH_ASKPASS: askpass, SSH_ASKPASS_REQUIRE: "force", GROK_BOT_SSH_PASSWORD: config.password });
  } finally { await rm(directory, { recursive: true, force: true }); }
}

function runSsh(config: VpsCredentials, command: string, runner: ProcessRunner): Promise<ProcessResult> {
  const sshArgs = buildSshArgs(config, command);
  return runWithPassword(config, "ssh", sshArgs, runner);
}

function runScp(config: VpsCredentials, localPath: string, remotePath: string, runner: ProcessRunner): Promise<ProcessResult> {
  const scpArgs = buildScpArgs(config, localPath, remotePath);
  return runWithPassword(config, "scp", scpArgs, runner);
}

export function gatewayUrlForVps(config: Pick<VpsCredentials, "host">): string {
  const host = config.host.includes(":") && !config.host.startsWith("[") ? `[${config.host}]` : config.host;
  return `http://${host}:${VPS_GATEWAY_PORT}`;
}

export function buildRemoteProvisionCommand(token: string): string {
  const docker = "DOCKER=$(command -v docker || true); if [ -z \"$DOCKER\" ]; then curl -fsSL https://get.docker.com | sh; DOCKER=$(command -v docker || true); fi; if [ -z \"$DOCKER\" ]; then echo 'Docker installation did not provide docker' >&2; exit 1; fi; if ! $DOCKER info >/dev/null 2>&1; then DOCKER=\"sudo -n docker\"; fi";
  const inspect = `existing_label=$($DOCKER inspect -f '{{index .Config.Labels "com.grok-bot.vps"}}' ${shellQuote(VPS_CONTAINER_NAME)} 2>/dev/null || true); if [ -n \"$existing_label\" ] && [ \"$existing_label\" != 1 ]; then echo 'Refusing to replace an unowned VPS container' >&2; exit 1; fi; if [ \"$existing_label\" = 1 ]; then $DOCKER rm --force ${shellQuote(VPS_CONTAINER_NAME)}; fi`;
  const run = [
    "$DOCKER", "run", "--detach", "--name", VPS_CONTAINER_NAME, "--label", VPS_OWNER_LABEL,
    "--restart", "unless-stopped", "--env", "SAND_SUPERVISOR_ENABLED=1", "--env", "SAND_BOX_AUTO_UPDATE=0",
    "--env", "SAND_USE_EXISTING_BOX_EXEC_DAEMON=1", "--env", "SAND_TREE_SITTER_NODE_DEPS=/home/box/deps",
    "--env", "NODE_PATH=/home/box/deps", "--env", "SAND_GATEWAY_BIND_HOST=0.0.0.0", "--env", `SAND_HOST_PORT=${VPS_GATEWAY_PORT}`,
    "--env", `SAND_GATEWAY_TOKEN=${token}`, "--publish", `0.0.0.0:${VPS_GATEWAY_PORT}:${VPS_GATEWAY_PORT}`,
    "--volume", "grok-bot-vps-workspace:/workspace", "--volume", "grok-bot-vps-data:/home/box/sand-data",
    "--mount", `type=bind,src=${REMOTE_RUNTIME_PATH},dst=/home/box/sand-host/host-main.cjs,readonly`, VPS_BOX_IMAGE,
  ].map((value, index) => index === 0 ? value : shellQuote(value)).join(" ");
  return `set -eu; mkdir -p ${shellQuote(REMOTE_RUNTIME_DIR)}; ${docker}; ${inspect}; $DOCKER pull ${shellQuote(VPS_BOX_IMAGE)}; ${run}`;
}

async function runtimePath(config: VpsCredentials): Promise<string> {
  if (config.hostMainPath != null) return config.hostMainPath;
  const moduleDirectory = dirname(fileURLToPath(import.meta.url));
  for (const candidate of [resolve(moduleDirectory, "../host/host-main.cjs"), resolve(moduleDirectory, "../../host/host-main.cjs")]) {
    try { await readFile(candidate); return candidate; } catch {}
  }
  throw new Error("The packaged host-main.cjs runtime could not be found.");
}

async function gatewayReady(url: string, token: string): Promise<boolean> {
  try { return (await fetch(`${url}/health`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(2_000) })).ok; } catch { return false; }
}

export async function provisionVps(config: VpsCredentials, runner: ProcessRunner = runProcess): Promise<VpsGatewayConnection> {
  validateCredentials(config);
  const token = randomBytes(32).toString("hex");
  const localDirectory = await mkdtemp(join(tmpdir(), "grok-bot-vps-"));
  const staged = join(localDirectory, "host-main.cjs");
  try {
    await writeFile(staged, await readFile(await runtimePath(config)), { mode: 0o600 });
    const prepared = await runSsh(config, `mkdir -p ${shellQuote(REMOTE_RUNTIME_DIR)}`, runner);
    if (!prepared.ok) throw new Error(`Could not prepare the VPS runtime directory: ${prepared.output}`);
    const uploaded = await runScp(config, staged, REMOTE_RUNTIME_PATH, runner);
    if (!uploaded.ok) throw new Error(`Could not upload host-main.cjs to VPS: ${uploaded.output}`);
    const started = await runSsh(config, buildRemoteProvisionCommand(token), runner);
    if (!started.ok) throw new Error(`Could not provision the VPS Docker box: ${started.output}`);
    const url = gatewayUrlForVps(config), deadline = Date.now() + (config.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS);
    while (Date.now() < deadline) {
      if (await gatewayReady(url, token)) return { gatewayUrl: url, token };
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 1_000));
    }
    throw new Error("The VPS Docker box did not expose its gateway within the timeout.");
  } finally { await rm(localDirectory, { recursive: true, force: true }); }
}

export async function stopVps(config: VpsCredentials, runner: ProcessRunner = runProcess): Promise<void> {
  const result = await runSsh(config, `set -eu; DOCKER=$(command -v docker || echo 'sudo -n docker'); label=$($DOCKER inspect -f '{{index .Config.Labels "com.grok-bot.vps"}}' ${shellQuote(VPS_CONTAINER_NAME)} 2>/dev/null || true); [ -z \"$label\" ] || [ \"$label\" = 1 ] || { echo 'Refusing to stop an unowned VPS container' >&2; exit 1; }; [ -z \"$label\" ] || $DOCKER stop ${shellQuote(VPS_CONTAINER_NAME)}`, runner);
  if (!result.ok) throw new Error(`Could not stop the VPS Docker box: ${result.output}`);
}

export async function removeVps(config: VpsCredentials, runner: ProcessRunner = runProcess): Promise<void> {
  const result = await runSsh(config, `set -eu; DOCKER=$(command -v docker || echo 'sudo -n docker'); label=$($DOCKER inspect -f '{{index .Config.Labels "com.grok-bot.vps"}}' ${shellQuote(VPS_CONTAINER_NAME)} 2>/dev/null || true); [ -z \"$label\" ] || [ \"$label\" = 1 ] || { echo 'Refusing to remove an unowned VPS container' >&2; exit 1; }; [ -z \"$label\" ] || $DOCKER rm --force ${shellQuote(VPS_CONTAINER_NAME)}`, runner);
  if (!result.ok) throw new Error(`Could not remove the VPS Docker box: ${result.output}`);
}
