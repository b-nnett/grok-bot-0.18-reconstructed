export type SandBoxRuntime = "remote" | "local-docker" | "custom";

export interface SandCustomGatewayDestination {
  readonly url: string;
}

export const DEFAULT_SAND_BOX_RUNTIME: SandBoxRuntime = "remote";

export function isSandBoxRuntime(value: unknown): value is SandBoxRuntime {
  return value === "remote" || value === "local-docker" || value === "custom";
}

export function isSandCustomGatewayDestination(value: unknown): value is SandCustomGatewayDestination {
  if (typeof value !== "object" || value == null || Array.isArray(value)) return false;
  const url = Reflect.get(value, "url");
  if (typeof url !== "string" || url.trim().length === 0) return false;
  try {
    const parsed = new URL(url);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.username.length === 0 && parsed.password.length === 0;
  } catch { return false; }
}
