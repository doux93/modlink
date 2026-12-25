import type { DiagReport, StepReport } from "../types";

export function countResults(steps: StepReport[]) {
  const result = { pass: 0, warn: 0, fail: 0, skip: 0 };
  for (const s of steps) result[s.result]++;
  return result;
}

export function priorityIssue(steps: StepReport[]) {
  return steps.find(s => s.result === "fail") ?? steps.find(s => s.result === "warn");
}

// Exclude raw traffic from summaries, including values interpolated into common fields.
export function clean(value: string) {
  return value
    .replace(/(?<![\w:])(?:[0-9a-f]{0,4}:){2,8}[0-9a-f]{0,4}(?![\w:])/gi, token =>
      token.includes("::") || token.split(":").length === 8 ? "[IP]" : token)
    .replace(/\d{12,}/g, "[设备标识]")
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "[IP]")
    .replace(/(?:AT\+CPIN\s*=|(?:password|api[_-]?key)\s*[=:])[^\r\n]*/gi, "[已隐藏]");
}

export function summaryForAI(steps: StepReport[]) {
  return steps.filter(s => s.result !== "skip").map(s => {
    const codes = s.raw.filter(line => /^\+CM[ES] ERROR:\s*\d+$/i.test(line.trim()));
    return clean([s.title + " [" + s.result + "]", s.detail, s.reason, s.suggestion, ...codes].filter(Boolean).join("\n"));
  }).join("\n\n").slice(0, 12000);
}

function esc(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function diagnosticHtml(r: DiagReport, meta: {
  port: string; profile: string; started: number; result: string; duration: string; includeRaw: boolean;
}) {
  const summary = countResults(r.steps);
  const status = r.cancelled ? "skip" : r.overall;
  const color: Record<string, string> = { pass: "#18a058", warn: "#f0a020", fail: "#d03050", skip: "#999" };
  // 导出 HTML 里不能用 Vue 组件对象（会渲染为 [object Object]），用文本符号
  const ICON_GLYPH: Record<string, string> = {
    pass: "✔",
    warn: "!",
    fail: "✘",
    skip: "-",
    running: "…",
    pending: "○",
  };
  const rows = r.steps
    .map(
      (s) => `
    <div class="step">
      <div class="head" style="color:${color[s.result]}">${ICON_GLYPH[s.result] ?? "?"} ${esc(clean(s.title))}
        <small>${s.elapsed_ms} ms</small></div>
      ${s.detail ? `<div class="detail">${esc(clean(s.detail))}</div>` : ""}
      ${s.reason ? `<div class="reason">原因：${esc(clean(s.reason))}</div>` : ""}
      ${s.suggestion ? `<div class="sugg">建议：${esc(clean(s.suggestion))}</div>` : ""}
      ${meta.includeRaw && s.raw.length ? `<pre>${esc(s.raw.join("\n"))}</pre>` : ""}
      ${(meta.includeRaw ? s.collected : [])
        .map(([c, lines]) => `<pre class="collect">${esc(c)}\n${esc(lines.join("\n"))}</pre>`)
        .join("")}
    </div>`
    )
    .join("");
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>诊断报告</title>
<style>
body{font-family:"Segoe UI","Microsoft YaHei",sans-serif;max-width:820px;margin:32px auto;padding:0 20px;color:#222}
h1{font-size:22px} .meta{color:#666;font-size:13px;margin-bottom:20px}
.overall{padding:12px 16px;border-radius:8px;font-weight:600;margin:16px 0;background:${
    { pass: "#e8f5ec", warn: "#fdf3e3", fail: "#fbebee", skip: "#eee" }[status]
  };color:${color[status]}}
.step{border:1px solid #e5e7eb;border-radius:8px;padding:12px 16px;margin-bottom:10px}
.head{font-weight:600} .head small{color:#999;font-weight:400;margin-left:8px}
.detail{color:#555;margin-top:4px} .reason{color:#d03050;margin-top:4px} .sugg{color:#0369a1;margin-top:4px}
pre{background:#f6f8fa;border-radius:6px;padding:8px 10px;font-size:12px;overflow-x:auto;margin-top:8px}
.collect{border-left:3px solid #f0a020}

</style></head><body>
<h1>设备诊断报告</h1>
<div class="meta">工具：ModuLink Studio ｜ 流程：${esc(clean(r.flow_name))} ｜ 端口：${esc(meta.port)}
 ｜ 型号：${esc(clean(meta.profile))} ｜ 时间：${new Date(meta.started).toLocaleString("zh-CN")}</div>
<div class="overall">${ICON_GLYPH[status] ?? ""} ${esc(meta.result)}</div>
<div class="meta">检查项：${r.steps.length} ｜ 通过：${summary.pass} ｜ 警告：${summary.warn} ｜ 失败：${summary.fail} ｜ 耗时：${esc(meta.duration)}</div>
<div class="meta">跳过 ${summary.skip} 项 · ${meta.includeRaw ? "含原始通信内容，请妥善保管" : "摘要报告，已省略原始通信内容"}</div>
${rows}
</body></html>`;
}
