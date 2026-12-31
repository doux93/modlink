// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { argumentHint, commandGuide, completions, searchGuide } from "../../src/services/commandGuide";
import { observe, type Readings } from "../../src/services/modemReadings";
import { createSerialEvents } from "../../src/services/serialEvents";
import { projects, rememberProject, readProjects, matchProject, saveDisplay, removeProject } from "../../src/services/recentProjects";
import type { Frame, KnowledgeStore, ModuleProfile } from "../../src/types";
import type { DeviceSession } from "../../src/types/device";

const frame = (text:string,ts=1):Frame => ({port:"COM4",generation:2,seq:ts,ts,dir:"rx",kind:"response",text});
describe("passive status", () => {
  it("distinguishes CSQ boundaries from unavailable measurements", () => {
    const out:Readings={};
    for (const [n,value] of [[0,"≤-113 dBm"],[15,"-83 dBm"],[31,"≥-51 dBm"],[99,"未知"]]) {
      observe(out,frame(`+CSQ: ${n},99`));
      expect(out.signal?.value).toBe(value);
    }
  });
  it("accepts registration queries and unsolicited status without overwriting newer data", () => {
    const out:Readings={};
    observe(out,frame('+CEREG: 2,5,"12AF","00123456",7',4));
    observe(out,frame("+CREG: 3",3));
    expect(out.network?.value).toBe("漫游");
    observe(out,frame('+CEREG: 1,"ABCD","FF"',5));
    expect(out.network?.value).toBe("已注册");
  });
  it("isolates stale generations, ports, outbound data and binary frames", () => {
    const session:DeviceSession={port:"COM4",baud:9600,generation:2,profileId:"generic",connected:true,firmware:""};
    const events=createSerialEvents({sessions:[session],framesByPort:{},rxBytes:0,txBytes:0,lastError:""});
    const f=frame("+CPIN: READY");
    for (const data of [{generation:1},{port:"COM5"},{dir:"tx" as const},{hex:"AB"}]) events.receive({...f,...data});
    expect(session.readings?.sim).toBeUndefined();
    events.receive(f);
    expect(session.readings?.sim?.value).toBe("就绪");
    events.receive(frame("+CMS ERROR: 10"));
    expect(session.readings?.sim?.value).toBe("就绪");
    events.receive(frame("+CME ERROR: 10"));
    expect(session.readings?.sim?.warn).toBe(true);
  });
  it("only summarizes valid addresses for CID 1", () => {
    const out:Readings={};
    observe(out,frame("+CGPADDR: 2,10.0.0.1"));
    expect(out.address).toBeUndefined();
    for (const ip of ["0.0.0.0","256.1.2.3","::"]) {
      observe(out,frame(`+CGPADDR: 1,"${ip}"`));
      expect(out.address?.warn).toBe(true);
    }
    observe(out,frame('+CGPADDR: 1,"10.0.0.1"'));
    expect(out.address?.value).toBe("已获取");
    expect(JSON.stringify(out)).not.toContain("10.0.0.1");
  });
});
describe("local AT assistance", () => {
  const all=commandGuide(null);
  it("supports Chinese intent and partial command names", () => {
    expect(searchGuide(all,"注册")[0].insert).toBe("AT+CEREG?");
    expect(completions(all,"at+cs")[0].insert).toBe("AT+CSQ");
    expect(completions(all,"AT+").length).toBeLessThanOrEqual(5);
  });
  it("does not replace complete data, arguments or multiple lines", () => {
    for(const text of ["AT+CSQ","AT+CPIN?","AT+CGDCONT=1","AT+CS\nAT","payload"]) expect(completions(all,text)).toEqual([]);
  });
  it("uses profile syntax, honors risk and excludes incompatible docs", () => {
    const profile={name:"A",id:"A",series:"A",model_codes:["A1"],at_commands:[{cmd:"AT+CFUN",syntax:"AT+CFUN=<fun>[,<rst>]",risk:"reboot"}]} as ModuleProfile;
    const knowledge={at_docs:[{applies_to:["B1"],commands:[{cmd:"AT+OTHER"}]}]} as KnowledgeStore;
    const catalog=commandGuide(knowledge,profile);
    expect(searchGuide(catalog,"AT+OTHER")).toHaveLength(0);
    const cmd=searchGuide(catalog,"AT+CFUN")[0];
    expect(cmd.risk).toBe("reboot");
    expect(argumentHint(cmd,'AT+CFUN="a,b",')).toBe("参数 2 · <rst>");
    expect(argumentHint(cmd,"AT+CFUN=?")).toBe("");
  });
});
describe("project metadata", () => {
  const port={name:"COM4",description:"AT"};
  beforeEach(()=>{ projects.value=[]; localStorage.clear(); });
  it("rejects corrupt or invalid records and keeps only six recent projects", () => {
    expect(readProjects("bad")).toEqual([]);
    for(let i=0;i<8;i++) rememberProject(port,115200,String(i));
    const first=projects.value[0];
    expect(first.label).toBe("7");
    expect(readProjects(JSON.stringify([{...first,baud:-1},...projects.value]))).toHaveLength(6);
    expect(projects.value).toHaveLength(6);
  });
  it("will not substitute ports when descriptions change or a peer is absent", () => {
    const item=rememberProject(port,57600,"bench",{name:"COM5",description:"Log"});
    expect(matchProject(item,[{...port,description:"different"}]).at).toBeUndefined();
    expect(matchProject(item,[port]).log).toBeUndefined();
    saveDisplay(item,false,true);
    const saved=rememberProject(port,57600,"bench");
    expect(projects.value).toHaveLength(1);
    expect(saved.showHex).toBe(true);
    expect(saved.showTime).toBe(false);
    removeProject(saved);
    saveDisplay(saved,true,false);
    expect(projects.value).toEqual([]);
  });
});
