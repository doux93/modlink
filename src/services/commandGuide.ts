import { splitAtArguments } from "../utils/atArgs";
import { applicableAtCommands } from "../knowledge";
import type { KnowledgeStore, ModuleProfile } from "../types";

const common = [
  ["AT+CSQ","AT+CSQ","查询信号质量。RSSI 为 0–31，99 表示读数未知。"],
  ["AT+CPIN","AT+CPIN?","查询 SIM 卡状态。READY 表示就绪。"],
  ["AT+CEREG","AT+CEREG?","查询 EPS 网络注册。1 为本地注册，5 为漫游，3 为被拒。"],
  ["AT+CGPADDR","AT+CGPADDR=1","查询 CID 1 已分配的地址。"],
  ["AT+CGMM","AT+CGMM","查询模组型号。"],
  ["AT+CGMR","AT+CGMR","查询固件版本。"],
  ["AT+CGATT","AT+CGATT?","查询分组域附着状态。"],
  ["AT+CGDCONT","AT+CGDCONT?","查询 PDP 上下文、CID 和 APN。"],
  ["AT+COPS","AT+COPS?","查询当前运营商。"],
  ["AT+CEER","AT+CEER","查询最近一次扩展错误。"],
  ["ATI","ATI","查询产品信息。"],
  ["AT","AT","测试 AT 通道。"],
];
export interface Guide {
  cmd:string; syntax:string; doc:string; example:string; risk:string; source:string; insert:string;
}
export function commandGuide(knowledge: KnowledgeStore | null, profile?: ModuleProfile) {
  const cmds = new Map<string,Guide>();
  for (const [cmd,insert,doc] of common)
    cmds.set(cmd,{cmd,insert,syntax:insert,doc,example:insert,risk:"none",source:"通用参考"});
  const local = (profile?.at_commands ?? []).map(command=>({command,applicability:"profile"}));
  for (const {command:c,applicability} of [...applicableAtCommands(knowledge, profile).reverse(),...local]) {
    const cmd = c.cmd.trim().toUpperCase().split(/[=?]/)[0];
    if (!/^AT[+^#$%A-Z0-9_-]*$/.test(cmd)) continue;
    const base = cmds.get(cmd);
    const insert = base?.insert ?? (c.syntax?.startsWith(cmd+"?") ? cmd+"?" : cmd);
    cmds.set(cmd,{cmd,insert,syntax:c.syntax || cmd,doc:c.doc || c.title || base?.doc || "",
      source:applicability==="profile" ? profile!.name : applicability==="series"?"系列参考":"指令库",
      risk:c.risk && c.risk!=="none" ? c.risk : base?.risk ?? "none",
      example:c.examples?.[0] || base?.example || ""});
  }
  return [...cmds.values()];
}
export function searchGuide(all:Guide[], query:string) {
  const q=query.trim().toUpperCase();
  if (!q) return all;
  const exact:Guide[]=[], prefix:Guide[]=[], other:Guide[]=[];
  for (const item of all) {
    if (item.cmd===q || item.insert===q) exact.push(item);
    else if (item.cmd.startsWith(q)) prefix.push(item);
    else if ((item.cmd+" "+item.doc+" "+item.syntax).toUpperCase().includes(q)) other.push(item);
  }
  return [...exact,...prefix,...other];
}
export function completions(all: Guide[], text:string) {
  if(!/^AT[+^#$%A-Za-z0-9_-]+$/i.test(text)) return [];
  const q=text.toUpperCase();
  return all.filter(item=>item.cmd.startsWith(q) && item.insert!==q)
    .sort((a,b)=>Number(b.cmd===q)-Number(a.cmd===q)).slice(0,5);
}

// Only describe simple write forms. A comma in a quoted APN is part of the value.
export function argumentHint(command: Guide | undefined, text: string) {
  if (!command || !text.includes("=") || text.trimEnd().endsWith("=?") ||
      !command.syntax.toUpperCase().startsWith(command.cmd+"=") ||
      /[\/|\r\n]/.test(command.syntax) || command.syntax.endsWith("=?")) return "";
  const names = command.syntax.slice(command.syntax.indexOf("=")+1).split(",");
  const index = Math.max(1,splitAtArguments(text).length);
  const name = names[index-1]?.replace(/[\[\]]/g,"").trim();
  return name ? `参数 ${index} · ${name}` : "";
}
