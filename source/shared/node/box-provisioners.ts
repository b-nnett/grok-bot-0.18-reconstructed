import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { spawn, type ChildProcess } from "node:child_process";

import {
  getLocalDockerStatus,
  startLocalDockerBox,
  stopLocalDockerBox,
} from "../../electron-main/box/local-docker-host-connector.js";

export interface BoxProvisionSpec {
  /** Stable id used by deprovision/status. SSH ids are generated when omitted. */
  readonly id?: string;
  readonly host?: string;
  readonly user?: string;
  readonly port?: number;
  /** For SSH this is the gateway bearer token. It is never included in errors. */
  readonly apiKey?: string;
  readonly settingsPath?: string;
  readonly sshKeyPath?: string;
  readonly image?: string;
  readonly containerName?: string;
}

export interface BoxProvisionResult {
  readonly gatewayUrl: string;
  readonly token: string;
}

export interface BoxProvisionStatus {
  readonly id: string;
  readonly state: "provisioned" | "stopped" | "unavailable" | "unknown";
  readonly detail: string;
  readonly gatewayUrl?: string;
}

export interface BoxProvisioner {
  readonly id: string;
  readonly label: string;
  readonly requiresApiKey: boolean;
  provision(spec: BoxProvisionSpec): Promise<BoxProvisionResult>;
  deprovision(id: string): Promise<void>;
  status(id: string): Promise<BoxProvisionStatus>;
}

const API_KEY_PATTERN = /^[A-Za-z0-9_-]{32,256}$/;
const HOSTNAME_PATTERN = /^(?=.{1,253}$)(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)*[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const USER_PATTERN = /^[A-Za-z_][A-Za-z0-9_.-]{0,31}$/;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

export function validateBoxHost(host: string): void {
  const value = host.trim();
  const ipv6 = value.startsWith("[") && value.endsWith("]") && value.length > 2;
  const ipv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(value) && value.split(".").every((part) => Number(part) <= 255);
  if (!ipv6 && !ipv4 && !HOSTNAME_PATTERN.test(value)) throw new Error("Box host must be a hostname, IPv4 address, or bracketed IPv6 address.");
}

export function validateBoxApiKey(apiKey: string): void {
  if (!API_KEY_PATTERN.test(apiKey)) throw new Error("Box apiKey must be 32-256 characters using letters, digits, '_' or '-'.");
}

function validateSpec(spec: BoxProvisionSpec, requiresApiKey: boolean): void {
  if (spec.id !== undefined && !ID_PATTERN.test(spec.id)) throw new Error("Box provisioner id has an invalid format.");
  if (spec.host === undefined || spec.host.trim() === "") throw new Error("Box host is required.");
  validateBoxHost(spec.host);
  if (spec.user !== undefined && !USER_PATTERN.test(spec.user)) throw new Error("SSH user has an invalid format.");
  if (spec.port !== undefined && (!Number.isInteger(spec.port) || spec.port < 1 || spec.port > 65535)) throw new Error("SSH port must be an integer from 1 to 65535.");
  if (requiresApiKey && spec.apiKey === undefined) throw new Error("This box provisioner requires an apiKey.");
  if (spec.apiKey !== undefined) validateBoxApiKey(spec.apiKey);
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function run(command: string, args: readonly string[]): Promise<{ readonly ok: boolean; readonly output: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, [...args], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const append = (chunk: Buffer): void => { output += chunk.toString(); if (output.length > 20_000) output = output.slice(-20_000); };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    child.once("error", (error) => resolve({ ok: false, output: `${output}\n${error.message}`.trim() }));
    child.once("close", (code) => resolve({ ok: code === 0, output: output.trim() }));
  });
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", () => resolve()); });
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (address == null || typeof address === "string") throw new Error("Could not allocate a local SSH forwarding port.");
  return address.port;
}

function gatewayIsReady(url: string, token: string): Promise<boolean> {
  return fetch(`${url}/health`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(2_000) }).then((response) => response.ok).catch(() => false);
}

const localIds = new Map<string, string>();
export const LocalDockerProvisioner: BoxProvisioner = {
  id: "local-docker", label: "Local Docker", requiresApiKey: false,
  async provision(spec) {
    if (spec.host !== undefined && spec.host !== "localhost" && spec.host !== "127.0.0.1") throw new Error("Local Docker only accepts localhost or 127.0.0.1.");
    if (spec.settingsPath === undefined || !spec.settingsPath.startsWith("/")) throw new Error("Local Docker requires an absolute settingsPath.");
    const connection = await startLocalDockerBox(spec.settingsPath);
    if (connection.token == null) throw new Error("Local Docker did not return a gateway token.");
    localIds.set(spec.id ?? this.id, spec.settingsPath);
    return { gatewayUrl: connection.baseUrl, token: connection.token };
  },
  async deprovision(id) { if (!localIds.has(id) && id !== this.id) throw new Error(`Unknown local Docker box id: ${id}`); await stopLocalDockerBox(); localIds.delete(id); },
  async status(id) {
    if (!localIds.has(id) && id !== this.id) return { id, state: "unknown", detail: "No local Docker box has been provisioned with this id." };
    const path = localIds.get(id);
    if (path === undefined) return { id, state: "unknown", detail: "Unknown local Docker box id." };
    const status = await getLocalDockerStatus(path);
    return { id, state: !status.available ? "unavailable" : status.ready ? "provisioned" : "stopped", detail: status.detail, ...(status.ready ? { gatewayUrl: "http://127.0.0.1:1340" } : {}) };
  },
};

interface SshRecord { readonly spec: BoxProvisionSpec; readonly remoteName: string; readonly localPort: number; readonly token: string; tunnel: ChildProcess; }
const sshRecords = new Map<string, SshRecord>();

export const GenericSshProvisioner: BoxProvisioner = {
  id: "generic-ssh", label: "Generic SSH", requiresApiKey: true,
  async provision(spec) {
    validateSpec(spec, true);
    const host = spec.host!; const port = spec.port ?? 22; const user = spec.user ?? "root";
    const id = spec.id ?? `ssh:${host}:${port}`; const remoteName = spec.containerName ?? `grok-bot-box-${randomBytes(6).toString("hex")}`;
    const token = spec.apiKey!; const image = spec.image ?? "public.ecr.aws/k0i0n2g5/cursorenvironments/universal:sand-box-latest";
    const target = `${user}@${host}`;
    const remote = `if ! command -v docker >/dev/null 2>&1; then curl -fsSL https://get.docker.com | sudo sh; fi && (docker rm -f ${shellQuote(remoteName)} >/dev/null 2>&1 || true) && docker run -d --name ${shellQuote(remoteName)} --restart unless-stopped --label com.grok-bot.provisioner=${shellQuote(this.id)} -e SAND_GATEWAY_BIND_HOST=0.0.0.0 -e SAND_HOST_PORT=1340 -e SAND_GATEWAY_TOKEN=${shellQuote(token)} -p 127.0.0.1:1340:1340 ${shellQuote(image)}`;
    const created = await run("ssh", ["-p", String(port), ...(spec.sshKeyPath == null ? [] : ["-i", spec.sshKeyPath]), target, remote]);
    if (!created.ok) throw new Error(`SSH Docker provisioning failed: ${created.output}`);
    const localPort = await freePort();
    const tunnel = spawn("ssh", ["-N", "-T", "-o", "ExitOnForwardFailure=yes", "-p", String(port), ...(spec.sshKeyPath == null ? [] : ["-i", spec.sshKeyPath]), "-L", `${localPort}:127.0.0.1:1340`, target], { stdio: "ignore" });
    await new Promise<void>((resolve, reject) => { const timer = setTimeout(() => resolve(), 500); tunnel.once("error", reject); tunnel.once("exit", (code) => { if (code !== 0) reject(new Error("SSH gateway tunnel exited before it was established.")); }); });
    const gatewayUrl = `http://127.0.0.1:${localPort}`;
    if (!(await gatewayIsReady(gatewayUrl, token))) { tunnel.kill(); throw new Error("Remote Docker box did not expose its gateway."); }
    sshRecords.set(id, { spec, remoteName, localPort, token, tunnel });
    return { gatewayUrl, token };
  },
  async deprovision(id) {
    const record = sshRecords.get(id); if (record == null) throw new Error(`Unknown SSH box id: ${id}`);
    record.tunnel.kill(); const host = record.spec.host!; const target = `${record.spec.user ?? "root"}@${host}`;
    await run("ssh", ["-p", String(record.spec.port ?? 22), ...(record.spec.sshKeyPath == null ? [] : ["-i", record.spec.sshKeyPath]), target, `docker rm -f ${shellQuote(record.remoteName)}`]);
    sshRecords.delete(id);
  },
  async status(id) {
    const record = sshRecords.get(id); if (record == null) return { id, state: "unknown", detail: "No SSH box has been provisioned with this id." };
    const target = `${record.spec.user ?? "root"}@${record.spec.host!}`;
    const result = await run("ssh", ["-p", String(record.spec.port ?? 22), ...(record.spec.sshKeyPath == null ? [] : ["-i", record.spec.sshKeyPath]), target, `docker inspect -f '{{.State.Running}}' ${shellQuote(record.remoteName)}`]);
    return { id, state: result.ok && result.output === "true" ? "provisioned" : "stopped", detail: result.ok ? "Remote Docker box is running." : result.output };
  },
};

const provisioners = new Map<string, BoxProvisioner>();
export function registerBoxProvisioner(provisioner: BoxProvisioner): void { if (!ID_PATTERN.test(provisioner.id)) throw new Error("Box provisioner id has an invalid format."); if (provisioners.has(provisioner.id)) throw new Error(`Box provisioner already registered: ${provisioner.id}`); provisioners.set(provisioner.id, provisioner); }
export function getBoxProvisioner(id: string): BoxProvisioner { const provisioner = provisioners.get(id); if (provisioner == null) throw new Error(`Unknown box provisioner: ${id}`); return provisioner; }
export function listBoxProvisioners(): readonly BoxProvisioner[] { return [...provisioners.values()]; }
registerBoxProvisioner(LocalDockerProvisioner);
registerBoxProvisioner(GenericSshProvisioner);
