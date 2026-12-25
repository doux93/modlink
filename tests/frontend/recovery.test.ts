// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { createPinia } from "pinia";
import { applyBackup, decodeBackup, encodeBackup, MAX_BACKUP } from "../../src/services/workspaceBackup";
import { useUiPrefs } from "../../src/composables/useUiPrefs";
import { diagnosticHtml, priorityIssue, summaryForAI } from "../../src/services/diagnosticReport";
import { useSerialStore } from "../../src/stores/serial";
import type { DiagReport, QuickCmdsFile, StepReport } from "../../src/types";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), stop: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => mocks.stop }));
const file: QuickCmdsFile = {
  schema: "modulink/quickcmds@1", name: "test", warnings: ["private path"],
  loop:{ times:2, interval_ms:40 }, groups:[{name:"测试", items:[{
    text:"AT+{{查询}}", format:"text", note:"test", favorite:true, selected:false, append_newline:true,
  }]}],
};
describe("portable settings", () => {
  it("keeps favorites and templates without copying unrelated settings", () => {
    localStorage.setItem("ml.port.COM3", "device-name");
    const text = encodeBackup(Object.assign({}, file, { secret: "secret-data" }));
    for (const value of ["private path","secret-data","device-name"]) expect(text).not.toContain(value);
    expect(decodeBackup(text).file?.groups).toEqual(file.groups);
  });
  it("rejects unsupported and structurally invalid input before any changes", () => {
    for (const invalid of ["{", "null", "x".repeat(MAX_BACKUP+1), encodeBackup(file).replace("workspace@1","workspace@9"),
      encodeBackup(file).replace("AT+{{查询}}","AT+{{}}"), encodeBackup(file).replace('"times": 2','"times": -1')])
      expect(() => decodeBackup(invalid)).toThrow();
  });
  it("leaves the current theme intact after a storage failure", async () => {
    const restored = decodeBackup(encodeBackup(file));
    const ui = useUiPrefs(), original = ui.theme.value;
    restored.ui.theme = original === "dark" ? "light" : "dark";
    await expect(applyBackup(restored, async () => { throw Error("disk full"); })).rejects.toThrow("disk full");
    expect(ui.theme.value).toBe(original);
  });
  it("never clears existing shortcuts on a UI-only restore", async () => {
    const write = vi.fn();
    await applyBackup(decodeBackup(encodeBackup(null)), write);
    expect(write).not.toHaveBeenCalled();
  });
});
const step: StepReport = { id:"sim", title:"<SIM>", result:"fail", raw:["123456789012345","AT+CPIN=1234","+CME ERROR: 10"],
  reason:"123456789012345", detail:"10.1.2.3", suggestion:"核对卡槽", elapsed_ms:100, collected:[["AT+X",["raw-secret"]]] };
const report: DiagReport = { flow_id:"test", flow_name:"test", overall:"fail", aborted:true, cancelled:false, steps:[step] };
const meta = {port:"COM3",profile:"Test",duration:"100ms",started:1,result:"故障",includeRaw:false};
it("separates summary exports, AI drafts and explicitly requested raw evidence", () => {
  const html = diagnosticHtml(report, meta);
  expect(html).toContain("&lt;SIM&gt;");
  for (const text of [html, summaryForAI([step])]) {
    for (const secret of ["123456789012345","raw-secret","AT+CPIN=1234","10.1.2.3"]) expect(text).not.toContain(secret);
  }
  expect(summaryForAI([step])).toContain("+CME ERROR: 10");
  expect(diagnosticHtml(report,{...meta,includeRaw:true})).toContain("raw-secret");
  expect(priorityIssue([{...step,result:"warn"}, step])).toBe(step);
});
it("rolls back subscriptions on failed setup and initializes again exactly once",async () => {
  mocks.invoke.mockImplementation(async command => { if (command==="get_knowledge") throw Error("failed"); return []; });
  const s = useSerialStore(createPinia());
  await Promise.all([s.init(), s.init()]);
  expect(s.listening).toBe(false);
  expect(s.startupError).toContain("failed");
  expect(mocks.stop).toHaveBeenCalledTimes(4);
  mocks.invoke.mockImplementation(async command=>command==="get_knowledge"?{profiles:[]}:command==="load_quickcmds"?null:[]);
  await s.init();
  expect(s.listening).toBe(true);
  expect(s.startupError).toBe("");
});
it("rejects log channels and closing sessions at target selection", () => {
  const s = useSerialStore(createPinia());
  s.sessions = ["A","L"].map((port,i)=>({port,baud:115200,generation:i+1,connected:true,profileId:"",firmware:""}));
  s.deviceGroups.push({name:"A",id:"A",atPort:"A",logPort:"L"});
  expect(()=>s.executionTarget("L")).toThrow("日志口");
  s.sessions[0].closing=true;
  expect(()=>s.executionTarget("A")).toThrow("未连接");
});

it("redacts IPv6 and spaced credential labels without hiding a clock time", () => {
  const sensitive = { ...step, title:"卡号 123456789012345", detail:"当前 IP: 2001:db8::1",
    reason:"12:30:01 password = example", suggestion:"api_key : value42" };
  for (const summary of [summaryForAI([sensitive]), diagnosticHtml({...report,steps:[sensitive]},meta)]) {
    expect(summary).toContain("12:30:01");
    for (const token of ["2001:db8", "example", "123456789012345", "value42"]) expect(summary).not.toContain(token);
  }
});
