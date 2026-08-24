export const SUPPORTED_MACOS_ARCHITECTURES = Object.freeze(["arm64", "x64"]);
export const DEFAULT_MACOS_ARCHITECTURE = "arm64";

export function resolveMacosArchitecture(value = process.env.GROK_BOT_MACOS_ARCH ?? DEFAULT_MACOS_ARCHITECTURE) {
  const architecture = value?.trim();
  if (!SUPPORTED_MACOS_ARCHITECTURES.includes(architecture)) {
    throw new Error(
      `Unsupported macOS architecture ${JSON.stringify(architecture)}; expected one of ${SUPPORTED_MACOS_ARCHITECTURES.join(", ")}`,
    );
  }
  return architecture;
}

export const macosArchitecture = resolveMacosArchitecture();

export function macosShellExecutableName(architecture = macosArchitecture) {
  return resolveMacosArchitecture(architecture) === "x64" ? "Electron" : "Grok Bot";
}
