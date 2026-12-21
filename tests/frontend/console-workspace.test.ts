// @vitest-environment happy-dom
import { beforeEach, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useConsoleSession } from "../../src/composables/useConsoleSession";
import { useSerialStore } from "../../src/stores/serial";
import { makeFilter, newFilter, highlight, canCompare } from "../../src/utils/consoleFrames";
import { templateFields, fillCommands } from "../../src/utils/commandTemplates";
import { loadPort, portRole, rememberPort } from "../../src/utils/portPreferences";
import type { Frame, QuickCommand } from "../../src/types";

const frame = (hour: number, text: string): Frame => ({
  generation: 1, seq: hour, ts: new Date(2026, 2, 1, hour, 0, 30).getTime(),
  port: "COM1", dir: "rx", kind: "response", text,
});
const cmd = (text: string): QuickCommand => ({ text, format: "text", note: "", selected: true, append_newline: true });
beforeEach(() => {
  setActivePinia(createPinia());
  localStorage.clear();
});

it("intersects inclusive overnight ranges with receive and exclusion filters", () => {
  const rows = [frame(22, "CAT"), frame(23,"CAT"), frame(1,"cat"), frame(0,"Cat & Dog"),
    { ...frame(1, "cat"), dir: "tx" as const }];
  const filter = makeFilter({ keyword: "at", exclude: "DOG", from: "23:00:30", to: "01:00", kind: "rx" });
  expect(filter(rows)).toEqual(rows.slice(1,3));
  expect(makeFilter(newFilter())(rows)).toBe(rows);
  expect(makeFilter({ ...newFilter(), kind: "error" })([frame(0, "+CME ERROR: 10"), ...rows])).toHaveLength(1);
});
it("highlights literal text safely and bounds nodes without dropping long payloads", () => {
  expect(highlight("<em>A+[1]a+[1]", "a+[1]")).toEqual(["<em>","A+[1]","","a+[1]",""]);
  const long = "x".repeat(65000);
  expect(highlight(long, "X").join("")).toBe(long);
  expect(highlight(long, "x").length).toBeLessThan(210);
});
it("keeps drafts and filter state separate and retires them on reconnect", () => {
  const store = useSerialStore();
  store.sessions = ["A","B","L"].map((port, i) => ({ port, connected: true, generation: i+1, baud: 115200, firmware:"", profileId:"" }));
  store.deviceGroups.push({id:"A",name:"first",atPort:"A",logPort:"L"});
  store.activePort = "A";
  const c = useConsoleSession();
  c.workspace.value.input = "draft";
  c.workspace.value.filter.keyword = "sim";
  c.workspace.value.sendHex = true;
  expect(c.options.value.map(s=>s.port)).toEqual(["B"]);
  c.compare.value = "B";
  store.activePort = "B";
  expect(c.workspace.value.input).toBe("");
  expect(c.workspace.value.sendHex).toBe(false);
  expect(c.compare.value).toBe("");
  store.activePort = "A";
  expect(c.secondary.value).toBe("L");
  expect(c.workspace.value.filter.keyword).toBe("sim");
  expect(c.workspace.value.input).toBe("draft");
  store.sessions[0].generation++;
  expect(c.workspace.value.input).toBe("");
});
it("freezes both panes on immutable snapshots and resumes with incoming frames", () => {
  const store = useSerialStore();
  store.activePort = "A";
  store.deviceGroups.push({id:"A",name:"first",atPort:"A",logPort:"L"});
  store.framesByPort = { A:[frame(1,"one")], L:[frame(2,"log")] };
  const c = useConsoleSession();
  c.freeze();
  store.framesByPort.A = [frame(3,"two")];
  store.framesByPort.L = [];
  expect(c.displayedFrames.value[0].text).toBe("one");
  expect(c.logFrames.value).toHaveLength(1);
  c.freeze();
  expect(c.displayedFrames.value[0].text).toBe("two");
  expect(c.logFrames.value).toHaveLength(0);
});
it("uses an explicit allowlist for synchronized queries", () => {
  for (const value of ["ATI","AT+CSQ","at+cereg?"]) expect(canCompare(value)).toBe(true);
  for (const value of ["AT+CFUN=1","AT+CSQ;ATZ","AT\rAT","AT+UNKNOWN?","ATD123"]) expect(canCompare(value)).toBe(false);
});
it("expands named parameters only on snapshots and shares each value across a batch", () => {
  const items = [cmd("AT+X={{编号}},{{value}}"),cmd("AT+Y={{编号}}")];
  expect(templateFields(items)).toEqual(["编号","value"]);
  expect(fillCommands(items, new Map([["编号","1"],["value","$1"]])).map(x=>x.text)).toEqual(["AT+X=1,$1","AT+Y=1"]);
  expect(items[0].text).toContain("{{编号}}");
});
it("rejects unresolved, malformed or multiline templates", () => {
  for (const fragment of ["{{}}","{{abc","{{1bad}}","{{x}}\nAT"]) expect(()=>templateFields([cmd(fragment)])).toThrow();
  expect(()=>templateFields([{...cmd("{{x}}"),format:"hex"}])).toThrow();
  for (const value of ["","a;b","a\rAT","{{x}}"]) expect(()=>fillCommands([cmd("{{x}}")],new Map([["x", value]]))).toThrow();
});
it("does not infer AT roles from ambiguous driver labels", () => {
  const role = (description: string) => portRole({name:"COM2",description});
  expect(role("USB AT Port")).toBe("at");
  expect(role("USB Diagnostic Log Port")).toBe("log");
  for (const label of ["USB Serial Device","DATA","AT Log","Bluetooth"]) expect(role(label)).toBe("unknown");
});
it("does not reuse connection preferences if USB model or description changes", () => {
  const p = { name:"COM5", description:"AT Port", usb_model:"0111:1111" };
  const saved = { baud:57600, name:"test", logKey:"", logBaud:921600 };
  rememberPort(p, saved);
  expect(loadPort(p)).toEqual(saved);
  expect(loadPort({...p, usb_model:"0111:2222"})).toBeUndefined();
  expect(loadPort({...p, description:"Debug"})).toBeUndefined();
  rememberPort(p, null);
  expect(loadPort(p)).toBeUndefined();
});
