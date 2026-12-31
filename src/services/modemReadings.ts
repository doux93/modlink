import type { Frame } from "../types";

export const probes = [
  {key:"sim", label:"SIM", cmd:"AT+CPIN?"},
  {key:"signal", label:"信号", cmd:"AT+CSQ"},
  {key:"network", label:"注册", cmd:"AT+CEREG?"},
  {key:"address", label:"地址", cmd:"AT+CGPADDR=1"},
] as const;
type Key = typeof probes[number]["key"] | "error";
export type Readings = Partial<Record<Key,{value:string; ts:number; warn:boolean; source:string}>>;
const states = ["未注册","已注册","搜索中","注册被拒","未知","漫游"];
const pins: Record<string,string> = { READY:"就绪","SIM PIN":"需要 PIN","SIM PUK":"需要 PUK" };
const simErrors: Record<string,string> = {10:"未检测到",11:"需要 PIN",12:"需要 PUK",13:"读卡异常",14:"繁忙"};

// No polling. Only accept bounded, recognized responses on the matched session.
export function observe(out: Readings, f: Frame) {
  if (f.dir !== "rx" || f.hex || f.text.length > 240) return;
  const line = f.text.trim();
  if (!line.startsWith("+")) return;
  function set(key: Key, value: string, warn=false, source="") {
    if ((out[key]?.ts ?? 0) <= f.ts) out[key] = {value,ts:f.ts,warn,source};
  }
  const pin = /^\+CPIN:\s*(READY|SIM PIN|SIM PUK)$/.exec(line);
  if (pin) return set("sim",pins[pin[1]],pin[1]!=="READY","CPIN");
  const error = /^\+(CM[ES]) ERROR:\s*(\d{1,5})$/.exec(line);
  if (error) {
    if (error[1]==="CME" && simErrors[error[2]]) set("sim",simErrors[error[2]],true,"CME");
    return set("error",error[1]+" "+error[2],true,"最近错误");
  }
  const signal = /^\+CSQ:\s*(\d+)\s*,\s*\d+$/.exec(line);
  if (signal) {
    const n = Number(signal[1]);
    const value = n>31 ? "未知" : (n===0?"≤":n===31?"≥":"") + (2*n-113) + " dBm";
    return set("signal",value,n<10 || n>31,"CSQ "+n);
  }
  const reg = /^\+(CEREG|CGREG|CREG):\s*(\d+)(?:\s*,\s*(\d+))?(?=\s*(?:,|$))/.exec(line);
  if (reg) {
    const n = Number(reg[3] ?? reg[2]);
    return set("network",states[n] ?? "未知",n!==1 && n!==5,reg[1]+" "+n);
  }
  const address = /^\+CGPADDR:\s*1\s*(?:,\s*"?([0-9a-f:.]+)"?)?$/i.exec(line);
  if (address) {
    const ip = address[1] ?? "";
    const v4 = ip.split(".");
    let valid = v4.length===4 && v4.every(v=>/^\d{1,3}$/.test(v) && Number(v)<=255) && v4.some(v=>Number(v)>0);
    if (ip.includes(":")) {
      try { valid = new URL("http://["+ip+"]").hostname!=="[::]"; } catch { valid=false; }
    }
    set("address",valid?"已获取":"未确认",!valid,"CID 1");
  }
}
