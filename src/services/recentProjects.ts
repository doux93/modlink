import { shallowRef } from "vue";
import type { PortInfo } from "../types";
import { readUiPreference, writeUiPreference } from "../utils/uiStorage";
import { portKey, validBaud } from "../utils/portPreferences";

const key = "ml.projects.1";
export interface Project {
  label: string; port: string; identity: string; baud: number;
  log: string; logIdentity: string; logBaud: number;
  time: number; showTime: boolean; showHex: boolean;
}

export function readProjects(raw: string | null): Project[] {
  try {
    const data = JSON.parse(raw ?? "[]");
    if (!Array.isArray(data)) return [];
    return data.filter((v: Project) => v && [v.port,v.label,v.identity,v.log,v.logIdentity].every(x =>
      typeof x === "string" && x.length < 1024) && v.port && v.identity &&
      validBaud(v.baud) && validBaud(v.logBaud) && typeof v.showTime === "boolean" &&
      typeof v.showHex === "boolean" && Number.isSafeInteger(v.time) && v.time > 0 && v.time < 8640000000000000).slice(0,6);
  } catch { return []; }
}
export const projects = shallowRef(readProjects(readUiPreference(key)));
function persist(list: Project[]) {
  projects.value = list.slice(0,6);
  writeUiPreference(key, JSON.stringify(projects.value));
}
export function removeProject(item: Project) {
  persist(projects.value.filter(p => p !== item));
}
export function forgetProjects(port: PortInfo) {
  persist(projects.value.filter(p => p.identity !== portKey(port)));
}
export function rememberProject(at: PortInfo, baud: number, label: string, log?: PortInfo, logBaud = 921600) {
  const identity = portKey(at);
  const prior = projects.value.find(p => p.identity === identity && p.label === label);
  const item: Project = { label, identity, port:at.name, baud, log:log?.name ?? "", logIdentity:log ? portKey(log) : "",
    logBaud, time:Date.now(), showTime:prior?.showTime ?? true, showHex:prior?.showHex ?? false };
  persist([item, ...projects.value.filter(p => p !== prior)]);
  return item;
}
export function saveDisplay(project: Project, showTime: boolean, showHex: boolean) {
  if (!projects.value.includes(project)) return;
  project.showTime = showTime;
  project.showHex = showHex;
  persist(projects.value);
}
export function matchProject(item: Project, ports: PortInfo[]) {
  const at = ports.find(p => portKey(p) === item.identity && p.name === item.port);
  const log = ports.find(p => portKey(p) === item.logIdentity && p.name === item.log && p.name !== at?.name);
  return { at, log };
}
