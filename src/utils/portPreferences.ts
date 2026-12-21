import type { PortInfo } from "../types";
import { readUiPreference, writeUiPreference } from "./uiStorage";

export function portRole(p: PortInfo) {
  const label = p.description.replace(/[_-]/g, " ");
  const log = /\b(?:diag(?:nostic)?|debug|trace|log(?:ging)?|dm|qdss)\b|日志|调试口/i.test(label);
  const at = /\bAT(?:\s*(?:port|command|interface))?\b|AT口|AT指令/i.test(label);
  return log === at ? "unknown" : log ? "log" : "at";
}

export const portKey = (p: PortInfo) => JSON.stringify([p.name, p.usb_model ?? "", p.description]);
export const validBaud = (value: number) => Number.isInteger(value) && value > 0 && value <= 4_000_000;
type Preference = { baud: number; name: string; logKey: string; logBaud: number };
export function loadPort(p: PortInfo) {
  try {
    const pref = JSON.parse(readUiPreference("ml.port." + portKey(p)) || "null") as Preference | null;
    if (pref && validBaud(pref.baud) && validBaud(pref.logBaud)
      && typeof pref.name === "string" && typeof pref.logKey === "string") return pref;
  } catch { /* A corrupt optional preference must not block connecting. */ }
}
export function rememberPort(p: PortInfo, preference: Preference | null) {
  writeUiPreference("ml.port." + portKey(p), preference ? JSON.stringify(preference) : null);
}
