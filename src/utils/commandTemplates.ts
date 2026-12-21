import type { QuickCommand } from "../types";

const parameter = /\{\{([\p{L}_][\p{L}_\d]{0,31})\}\}/gu;
const delimiters = /\{\{|\}\}/;

export function templateFields(commands: QuickCommand[]) {
  const fields = new Set<string>();
  for (const c of commands) {
    if (!delimiters.test(c.text)) continue;
    if (c.format !== "text") throw new Error("Hex 指令不支持参数模板");
    const rest = c.text.replace(parameter, (_, name) => { fields.add(name); return ""; });
    if (delimiters.test(rest) || /[\r\n]/.test(c.text) || !fields.size)
      throw new Error("请使用单行模板，例如 AT+CGDCONT={{编号}}");
  }
  return [...fields];
}

export function fillCommands(commands: QuickCommand[], values: Map<string, string>) {
  return commands.map(c => ({
    ...c,
    text: c.text.replace(parameter, (_, name) => {
      const value = values.get(name);
      if (!value?.trim() || /[\u0000-\u001f\u007f;{}]/.test(value))
        throw new Error("请填写全部参数，不能含控制字符、分号或花括号");
      return value;
    }),
  }));
}
