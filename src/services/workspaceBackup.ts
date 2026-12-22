import type { QuickCmdsFile, QuickCommand } from "../types";
import { templateFields } from "../utils/commandTemplates";
import { useUiPrefs } from "../composables/useUiPrefs";

export const MAX_BACKUP = 5 * 1024 * 1024;
const schema = "modulink/workspace@1";

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("备份格式或字段无效，请选择本软件导出的 .mlbackup 文件");
}
const uint = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 4294967295;

function command(c: QuickCommand) {
  check(c && typeof c.text === "string" && c.text.trim() && c.text.length <= 65536 && typeof c.note === "string");
  check(["text","hex"].includes(c.format) && typeof c.selected === "boolean" && typeof c.append_newline === "boolean");
  check(c.favorite == null || typeof c.favorite === "boolean");
  check(c.delay_ms == null || uint(c.delay_ms));
  check(c.legacy_slot == null || uint(c.legacy_slot));
  templateFields([c]);
  return { text: c.text, format: c.format, selected: c.selected, append_newline: c.append_newline,
    favorite: !!c.favorite, delay_ms: c.delay_ms, note: c.note, legacy_slot: c.legacy_slot };
}

// Reconstruct known fields only. Local settings, network credentials, port names,
// logs and execution history never enter the workspace file.
function commands(file: QuickCmdsFile): QuickCmdsFile {
  check(file?.schema === "modulink/quickcmds@1" && typeof file.name === "string");
  check(Array.isArray(file.groups) && file.groups.length >= 1 && file.groups.length <= 256);
  check(file.loop && uint(file.loop.times) && file.loop.times > 0 && uint(file.loop.interval_ms));
  const groups = file.groups.map(group => {
    check(group && typeof group.name === "string" && Array.isArray(group.items) && group.items.length <= 1000);
    return { name: group.name, items: group.items.map(command) };
  });
  return { schema: file.schema, name: file.name, groups, warnings: [],
    loop: { times: file.loop.times, interval_ms: file.loop.interval_ms } };
}

function preferences() {
  const ui = useUiPrefs();
  return { theme: ui.theme.value, fontSize: ui.fontSize.value, sidebarCollapsed: ui.sidebarCollapsed.value,
    quickPanelPreference: ui.quickPanelPreference.value };
}
export function encodeBackup(file: QuickCmdsFile | null) {
  const content = JSON.stringify({ schema, created: new Date().toISOString(), ui: preferences(),
    commands: file ? commands(file) : null }, null, 2);
  if (new TextEncoder().encode(content).length > MAX_BACKUP) throw new Error("备份超过 5 MiB 上限");
  return content;
}
export function decodeBackup(content: string) {
  if (new TextEncoder().encode(content).length > MAX_BACKUP) throw new Error("备份超过 5 MiB 上限");
  let value;
  try { value = JSON.parse(content); } catch { throw new Error("文件损坏，无法读取备份"); }
  check(value?.schema === schema && typeof value.created === "string" && Number.isFinite(Date.parse(value.created)));
  const ui: ReturnType<typeof preferences> = value.ui;
  check(ui && ["dark", "light"].includes(ui.theme) && ["open","closed","auto"].includes(ui.quickPanelPreference)
    && Number.isInteger(ui.fontSize) && ui.fontSize >= 10 && ui.fontSize <= 24 && typeof ui.sidebarCollapsed === "boolean");
  return { created: new Date(value.created).toLocaleString("zh-CN", { hour12: false }), ui, file: value.commands === null ? null : commands(value.commands) };
}

export async function applyBackup(data: ReturnType<typeof decodeBackup>, writeCommands: (file: QuickCmdsFile) => Promise<void>) {
  // Apply UI changes only once command persistence has succeeded.
  if (data.file) await writeCommands(data.file);
  const ui = useUiPrefs();
  ui.theme.value = data.ui.theme;
  ui.fontSize.value = data.ui.fontSize;
  ui.sidebarCollapsed.value = data.ui.sidebarCollapsed;
  ui.quickPanelPreference.value = data.ui.quickPanelPreference;
}
