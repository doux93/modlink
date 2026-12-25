<script setup lang="ts">
import {
  NButton,
  NCheckbox,
  NSelect,
  NTag,
  useDialog,
  useMessage,
} from "naive-ui";
import { ref, computed, watch, onMounted, onUnmounted } from "vue";
import { useRunClock } from "../composables/useRunClock";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Minus,
  Loader,
  Circle,
  Cable,
  Lightbulb,
} from "@lucide/vue";
import { useAsyncAction } from "../composables/useAsyncAction";
import { clean, priorityIssue, summaryForAI, countResults, diagnosticHtml } from "../services/diagnosticReport";
import EmptyState from "../components/EmptyState.vue";
import { useWorkspace } from "../composables/useWorkspace";
import { useUiPrefs } from "../composables/useUiPrefs";
import { useExecutionStore } from "../stores/execution";
import AppIcon from "../components/AppIcon.vue";
import { useSerialStore } from "../stores/serial";
import type { ExecutionTarget, DiagFlow, DiagFlowFull, DiagReport, DiagnosticStepEvent, StepReport } from "../types";
import UsecaseEditor from "./UsecaseEditor.vue";
import FlowStepList from "./FlowStepList.vue";

const store = useSerialStore();
const message = useMessage();
const dialog = useDialog();
const { connectDevice, openHistory } = useWorkspace();
const { activeView } = useUiPrefs();
const executions = useExecutionStore();
const confirming = ref(false);
interface RunContext { target: ExecutionTarget; flow: DiagFlow; profileId: string; profileName: string }
const runContext = ref<RunContext | null>(null);

const editorShow = ref(false);
const editorMode = ref<"create" | "edit" | "clone">("create");
const editorBase = ref<DiagFlowFull | null>(null);
function openEditor(mode: "create" | "edit" | "clone") {
  editorMode.value = mode;
  editorBase.value = mode === "create" ? null : (store.knowledge?.flows.find((f) => f.id === flowId.value) as unknown as DiagFlowFull) ?? null;
  editorShow.value = true;
}
function onFlowSaved(id: string) {
  if (id) flowId.value = id;
}

function onEditorSaved(id: string) {
  if (id) flowId.value = id;
}

const flowId = ref("network_attach");
const running = ref(false);
const steps = ref<StepReport[]>([]);
const report = ref<DiagReport | null>(null);
const expanded = ref<Set<string>>(new Set());
const runId = ref("");
const diagPort = computed(() => store.activeSession?.connected && !store.activeSession.closing
  && !store.deviceGroups.some(group => group.logPort === store.activePort) ? store.activePort : "");
const startedAt = ref(0);
const now = useRunClock(running);
const diagProfile = computed(() => {
  const profileId = store.sessions.find((session) => session.port === diagPort.value)?.profileId;
  return store.knowledge?.profiles.find((profile) => profile.id === profileId);
});

const CATEGORY_LABELS: Record<string, string> = {
  socket: "Socket 数据",
  mqtt: "MQTT",
  http: "HTTP",
  ftp: "FTP",
  network: "网络",
  power: "功耗/睡眠",
  sms: "短信",
  hardware: "外设/硬件",
  fota: "FOTA",
  misc: "其他",
};

/**
 * 适用流程 id 集合——由后端 list_applicable_flows 判定（与执行命令
 * 共用 modulink-core 同一实现，"能看到的一定能跑"）。null = 加载中，全放行。
 */
const applicableIds = ref<Set<string> | null>(null);

type FlowBucket = "recommended" | "standard" | "example" | "mine";
function flowBucket(flow: DiagFlow): FlowBucket {
  if (flow.kind !== "usecase") return "recommended";
  if (flow.id.startsWith("my_")) return "mine";
  if (flow.verified && flow.applies_to.length) return "standard";
  return "example";
}

let applicabilityVersion = 0;
async function refreshApplicable() {
  const version = ++applicabilityVersion;
  try {
    const ids = await invoke<string[]>("list_applicable_flows", {
      profileId: diagProfile.value?.id ?? null,
    });
    if (version === applicabilityVersion) applicableIds.value = new Set(ids);
  } catch {
    if (version === applicabilityVersion) applicableIds.value = null; // 查询失败时不过滤，后端执行时仍会兜底校验
  }
}

const flowOptions = computed(() => {
  const all = store.knowledge?.flows ?? [];
  const flows = applicableIds.value ? all.filter((f) => applicableIds.value!.has(f.id)) : all;
  const recommended = flows.filter((f) => flowBucket(f) === "recommended");
  const standard = flows.filter((f) => flowBucket(f) === "standard");
  const examples = flows.filter((f) => flowBucket(f) === "example");
  const mine = flows.filter((f) => flowBucket(f) === "mine");
  const groups: any[] = [
    {
      type: "group",
      label: "推荐检查",
      key: "recommended",
      children: recommended.map((f) => ({ label: f.name, value: f.id })),
    },
  ];
  const byCategory = (list: DiagFlow[], prefix: string, tag: string) => {
    const byCat = new Map<string, DiagFlow[]>();
    for (const f of list) {
      const bucket = byCat.get(f.category) ?? [];
      bucket.push(f);
      byCat.set(f.category, bucket);
    }
    for (const [cat, bucket] of [...byCat.entries()].sort()) {
      groups.push({
        type: "group",
        label: `${tag} · ${CATEGORY_LABELS[cat] ?? cat}（${bucket.length}）`,
        key: `${prefix}-${cat}`,
        children: bucket.map((f) => ({
          label: (f.verified ? "" : "◇ ") + f.name,
          value: f.id,
        })),
      });
    }
  };
  byCategory(standard, "standard", "标准测试用例");
  byCategory(mine, "mine", "我的流程");
  byCategory(examples, "example", "手册示例（未复核）");
  return groups.filter((g) => g.children.length);
});
const selectedFlow = computed(() => store.knowledge?.flows.find((flow) => flow.id === flowId.value));

// 切换流程时清空上一次的运行结果，避免旧步骤卡片残留挡住新流程的步骤列表
watch(flowId, () => {
  if (running.value || confirming.value) return; // 运行中不清（结果归属 runId，不会串）
  steps.value = [];
  report.value = null;
  expanded.value = new Set();
});

// 适用流程集合刷新后，若当前选中项已不适用（如切了端口/画像），自动回落
watch(
  () => applicableIds.value,
  (ids) => {
    if (!ids || running.value || confirming.value || report.value) return;
    if (flowId.value && !ids.has(flowId.value)) {
      flowId.value = ids.has("network_attach") ? "network_attach" : [...ids][0] ?? "";
    }
  }
);
const displaySteps = computed(() =>
  ((running.value || report.value ? runContext.value?.flow : selectedFlow.value)?.steps ?? []).map((planned, index) => {
    const completed = steps.value.find((step) => step.id === planned.id);
    if (completed) return completed;
    return {
      id: planned.id,
      title: planned.title,
      result: running.value && index === steps.value.length ? "running" : "pending",
      detail: "",
      reason: "",
      suggestion: "",
      raw: [] as string[],
      collected: [] as [string, string[]][],
      elapsed_ms: 0,
    };
  })
);
const progress = computed(() =>
  displaySteps.value.length ? (steps.value.length / displaySteps.value.length) * 100 : 0
);
const summary = computed(() => countResults(steps.value));
const elapsedMs = computed(() =>
  running.value && startedAt.value
    ? now.value - startedAt.value
    : steps.value.reduce((total, step) => total + step.elapsed_ms, 0)
);
const sameTarget = (context: RunContext) => diagPort.value === context.target.port
  && store.activeSession?.connected === true && store.activeSession.generation === context.target.sessionGeneration
  && store.activeProfileId === context.profileId;
const canReviewCurrent = computed(() => !!runContext.value && sameTarget(runContext.value));
watch(() => [store.activePort, store.activeSession?.generation, store.activeProfileId], () => {
  if (!running.value && !confirming.value && !report.value) { steps.value = []; runContext.value = null; }
});
let unlisten: UnlistenFn | null = null;
onMounted(async () => {
  await store.init();
  // 画像变化（切端口/自动识别/热重载知识库）时刷新适用流程集合
  watch(
    () => [diagProfile.value?.id, store.knowledge] as const,
    () => refreshApplicable(),
    { immediate: true }
  );
  unlisten = await listen<DiagnosticStepEvent>("diag://step", (e) => {
    if (running.value && e.payload.run_id === runId.value
        && !steps.value.some(s => s.id === e.payload.step.id)) steps.value.push(e.payload.step);
  });
});
onUnmounted(() => {
  unlisten?.();
});

const ICONS = {
  pass: CheckCircle2,
  warn: AlertTriangle,
  fail: XCircle,
  skip: Minus,
  running: Loader,
  pending: Circle,
} as const;

function confirmFlow(context: RunContext): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (value: boolean) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    dialog.warning({
      title: context.flow.verified ? "确认运行可能改变设备状态的流程" : "该流程未经实机复核",
      content: `${context.target.port} · ${context.flow.name}。此流程可能修改设备配置或触发联网。请确认已核对指令、参数及目标设备。`,
      positiveText: "确认并运行",
      negativeText: "取消",
      onPositiveClick: () => done(true),
      onNegativeClick: () => done(false),
      onMaskClick: () => done(false),
      onClose: () => done(false),
      // 兜底：万一 onClose 因 race condition 未触发，关闭动画结束后强制 settle
      onAfterLeave: () => done(false),
    });
  });
}

async function start() {
  if (running.value || confirming.value) return;
  if (!diagPort.value || !selectedFlow.value) { connectDevice(); return; }
  const selected = selectedFlow.value;
  const context: RunContext = {
    target: store.executionTarget(diagPort.value),
    flow: { ...selectedFlow.value, steps: [...selectedFlow.value.steps] },
    profileId: store.activeProfileId,
    profileName: diagProfile.value?.name ?? "未识别型号",
  };
  confirming.value = true;
  try {
    const allowUnverified = !context.flow.verified;
    if ((allowUnverified || context.flow.execution_mode !== "readonly") && !await confirmFlow(context)) return;
    if (!sameTarget(context)) { message.warning("当前设备已变化，请确认目标设备后重新开始检查"); return; }
    if (selectedFlow.value !== selected) { message.warning("检查流程已更新，请核对后重新开始检查"); return; }
    steps.value = []; report.value = null; expanded.value = new Set();
    includeRaw.value = false;
    onlyIssues.value = false;
    runContext.value = context;
    runId.value = crypto.randomUUID(); startedAt.value = Date.now(); now.value = startedAt.value;
    running.value = true;
    report.value = await invoke<DiagReport>("run_diagnostic", {
      port: context.target.port, sessionGeneration: context.target.sessionGeneration,
      flowId: context.flow.id, runId: runId.value, profileId: context.profileId || null, allowUnverified,
    });
    steps.value = report.value.steps;
    expanded.value = new Set(report.value.steps.filter((step) => step.result === "fail" || step.result === "warn").map((step) => step.id));
  } catch (e) {
    if (String(e) === "CANCELLED") message.info("诊断已取消");
    else message.error(String(e));
  } finally { running.value = false; confirming.value = false; cancelling.value = false; }
}

function analyzeReport() {
  if (!report.value || !runContext.value || !canReviewCurrent.value) return;
  const context = runContext.value;
  executions.pendingAiPrompt = `请分析这次设备诊断，区分已确认的问题与待验证原因，并建议下一项检查。\n设备：${context.target.port} · ${clean(context.profileName)}\n流程：${clean(context.flow.name)}\n结果：${overallText.value}\n\n`
    + summaryForAI(report.value.steps);
  activeView.value = "ai";
}
function viewEvidence() {
  onlyIssues.value = false;
  expanded.value = new Set(report.value?.steps.map((step) => step.id) ?? []);
  document.querySelector(".diag .steps")?.scrollIntoView({ behavior: "smooth", block: "start" });
}
function newCheck() {
  report.value = null; steps.value = []; runContext.value = null;
  const ids = applicableIds.value;
  if (ids && !ids.has(flowId.value)) flowId.value = ids.has("network_attach") ? "network_attach" : [...ids][0] ?? "";
}
function retest() {
  if (!runContext.value || !canReviewCurrent.value || running.value) return;
  flowId.value = runContext.value.flow.id;
  void start();
}

const cancelling = ref(false);
async function cancel() {
  if (!running.value || !runId.value || cancelling.value) return;
  const id = runId.value;
  cancelling.value = true;
  try {
    const accepted = await invoke<boolean>("cancel_diagnostic", { runId: id });
    if (!accepted && running.value && runId.value === id) {
      cancelling.value = false;
      message.warning("取消请求未生效，请核对运行状态后重试");
    }
  } catch (e) { if (runId.value === id) cancelling.value = false; message.error(String(e)); }
}

function toggle(id: string) {
  expanded.value.has(id) ? expanded.value.delete(id) : expanded.value.add(id);
  expanded.value = new Set(expanded.value);
}

const overallText = computed(() => {
  if (!report.value) return "";
  if (report.value.cancelled) return "检查已取消，结果不完整";
  if (report.value.aborted && !summary.value.fail && summary.value.warn) return "检查已暂停，需先处理提示项";
  if (report.value.overall === "pass" && (summary.value.fail || summary.value.warn)) return "必要检查已通过，选查项需关注";
  return { pass: "体检通过，未发现阻断问题", warn: "基本正常，但有需要注意的项", fail: "发现故障，请按建议处理" }[
    report.value.overall
  ];
});

function fmtDuration(ms: number) {
  if (ms < 1000) return `${ms} ms`;
  const seconds = Math.floor(ms / 1000);
  return seconds >= 60 ? `${Math.floor(seconds / 60)}分 ${seconds % 60}秒` : `${seconds}秒`;
}

const includeRaw = ref(false);
const onlyIssues = ref(false);
const issue = computed(() => priorityIssue(steps.value));
const shownSteps = computed(() => report.value && onlyIssues.value
  ? displaySteps.value.filter(s => s.result === "warn" || s.result === "fail") : displaySteps.value);
const { busy: exporting, run: doExport } = useAsyncAction("报告导出失败", text => message.error(text));
async function exportReport() {
  if (!report.value || !runContext.value) return;
  const port = runContext.value.target.port;
  const content = diagnosticHtml(report.value, {
    port, profile: runContext.value.profileName, started: startedAt.value, result: overallText.value,
    duration: fmtDuration(elapsedMs.value), includeRaw: includeRaw.value,
  });
  await doExport(async () => {
    const path = await saveDialog({
      defaultPath: `诊断报告_${port}_${Date.now()}.html`,
      filters: [{ name: "HTML 报告", extensions: ["html"] }],
    });
    if (!path) return;
    await invoke("save_text_file", { path, content });
    message.success("报告已导出，分享前请核对敏感信息");
  });
}
</script>

<template>
  <div class="diag">
    <header class="diag-head">
      <div>
        <div class="page-kicker">排障工作台</div><h2>设备诊断</h2>
        <p class="sub">从基础检查定位异常，查看证据，处理后复测。</p>
      </div>
      <div class="controls">
        <n-select v-if="!report"
          v-model:value="flowId"
          :disabled="running || confirming"
          :options="flowOptions"
          size="small"
          filterable
          style="width: 240px"
          placeholder="选择验证流程"
        />
        <n-button v-if="report" secondary @click="newCheck">开始新的检查</n-button>
        <n-button v-else-if="!running" type="primary" :disabled="!diagPort || !selectedFlow || confirming" :loading="confirming" @click="start">
          开始检查
        </n-button>
        <n-button v-else type="warning" :loading="cancelling" @click="cancel">{{ cancelling ? "正在取消" : "取消运行" }}</n-button>
        <n-button secondary @click="openHistory">历史记录</n-button>

      </div>
    </header>

    <div v-if="!report" class="task-path" aria-label="排障步骤">
      <span :class="{ done: !!diagPort }"><i>1</i> 连接设备</span><b>→</b>
      <span :class="{ current: !!diagPort && !report, done: !!report }"><i>2</i> 检查问题</span><b>→</b>
      <span :class="{ current: !!report }"><i>3</i> 处理与复测</span>
    </div>
    <EmptyState v-if="!diagPort && !running && !report" :icon="Cable" title="先连接需要检查的设备"
      description="连接后自动识别型号，并提供适用的检查流程。默认从入网连通性开始。" action-label="连接设备" @action="connectDevice" />
    <div v-if="(running || report) && runContext" class="run-target" role="status">
      {{ running ? '正在检查' : '本次结果' }}：<b>{{ runContext.target.port }} · {{ runContext.profileName }}</b> · {{ runContext.flow.name }}
      <span v-if="!canReviewCurrent" class="target-changed">当前设备已变化。本次结果仍属于上面的设备；复测与 AI 分析需使用同一设备会话。</span>
    </div>
    <section v-if="report" class="result-review" :class="report.cancelled ? 'result-cancelled' : `result-${report.overall}`">
      <div class="result-heading"><AppIcon :icon="report.cancelled ? ICONS.skip : ICONS[report.overall]" :size="22" /><div><h3>{{ overallText }}</h3><p>通过 {{ summary.pass }} 项 · 警告 {{ summary.warn }} 项 · 失败 {{ summary.fail }} 项 · 跳过 {{ summary.skip }} 项 · {{ fmtDuration(elapsedMs) }}</p></div></div>
      <div v-if="issue && !report.cancelled" class="priority">
        <strong>优先处理 · {{ issue.title }}</strong>
        <span>{{ issue.reason || issue.detail }}</span>
        <span v-if="issue.suggestion">{{ issue.suggestion }}</span>
      </div>
      <p v-else class="result-next">{{ report.cancelled ? "保留了已完成的步骤，可重新检查。" : "可导出本次报告，或继续在控制台调试。" }}</p>
      <div class="result-actions">
        <n-button v-if="!report.cancelled" type="primary" :disabled="!canReviewCurrent" @click="analyzeReport">{{ report.overall === 'pass' ? 'AI 解读结果' : 'AI 分析异常' }}</n-button>
        <n-button :disabled="!canReviewCurrent" @click="retest">处理后复测</n-button>
        <n-button @click="viewEvidence">查看原始证据</n-button><n-button :loading="exporting" @click="exportReport">导出报告</n-button>
        <n-button text :disabled="!canReviewCurrent" @click="activeView = 'console'">返回控制台</n-button>
      </div>
      <div class="review-options">
        <n-checkbox v-if="issue" size="small" v-model:checked="onlyIssues">只看异常</n-checkbox>
        <n-checkbox size="small" v-model:checked="includeRaw">导出时附原始通信内容</n-checkbox>
        <small>{{ includeRaw ? '可能包含设备标识、卡号及指令参数' : '默认导出摘要，分享前请检查内容' }}</small>
      </div>
    </section>
    <div v-if="diagPort && selectedFlow && !running && !report" class="run-meta">
      <span>{{ diagProfile?.name ?? "通用画像" }}</span>
      <span>{{ selectedFlow.steps.length }} 个检查项</span>
      <span v-if="selectedFlow.source" class="meta-source">来源：{{ selectedFlow.source }}</span>
      <n-tag v-if="selectedFlow.kind === 'checkup'" size="tiny" type="success" :bordered="false">
        推荐检查 · 内置
      </n-tag>
      <n-tag v-else-if="selectedFlow.id.startsWith('my_')" size="tiny" type="info" :bordered="false">
        我的流程 · 可编辑
      </n-tag>
      <n-tag v-else-if="selectedFlow.verified && selectedFlow.applies_to.length" size="tiny" type="success" :bordered="false">
        标准测试用例 · 已复核
      </n-tag>
      <n-tag v-else size="tiny" type="warning" :bordered="false">
        手册示例 · 仅供参考
      </n-tag>
      <n-tag v-if="selectedFlow.kind === 'usecase' && !selectedFlow.applies_to.length" size="tiny" type="warning" :bordered="false">
        未标适用型号，指令集可能与当前模组不符
      </n-tag>
      <n-tag v-if="selectedFlow.kind === 'usecase' && !selectedFlow.verified" size="tiny" type="warning" :bordered="false">
        未实机复核，参数（如服务器地址）可能需按实际调整
      </n-tag>
      <n-tag v-if="selectedFlow.execution_mode === 'readonly'" size="tiny" type="success" :bordered="false">
        只读检查
      </n-tag>
      <n-tag v-else-if="selectedFlow.execution_mode === 'mutating'" size="tiny" type="error" :bordered="false">
        可能修改设备
      </n-tag>
      <n-tag v-else size="tiny" type="default" :bordered="false">
        影响范围未标注
      </n-tag>
      <span v-if="running || report">{{ fmtDuration(elapsedMs) }}</span>
    </div>

    <ol class="plan-list" v-if="diagPort && selectedFlow && !running && !report">
      <li v-for="(step,i) in selectedFlow.steps" :key="step.id"><b>{{ String(i + 1).padStart(2, '0') }}</b>{{ step.title }}</li>
    </ol>
    <details v-if="diagPort && selectedFlow && !running && !report" class="check-plan">
      <summary>查看检查步骤与高级设置 · {{ selectedFlow.steps.length }} 项</summary>
      <FlowStepList :flow="selectedFlow" :disabled="running || confirming" @saved="onFlowSaved" />
      <div class="result-actions">
        <n-button size="small" :disabled="confirming" @click="openEditor('create')">新建流程</n-button>
        <n-button size="small" :disabled="confirming" @click="openEditor('clone')">另存流程</n-button>
        <n-button v-if="selectedFlow.id.startsWith('my_')" size="small" :disabled="confirming" @click="openEditor('edit')">编辑流程</n-button>
      </div>
    </details>
    <div v-if="diagPort && !selectedFlow && !running && !report" class="empty">当前型号没有可用检查流程，可在知识中心检查资料，或切换设备型号。</div>
    <div v-if="running" class="progress-area">
      <div class="progress-track"><span :style="{ width: `${progress}%` }" /></div>
      <div class="progress-summary">
        <span>{{ steps.length }} / {{ displaySteps.length }}</span>
        <span class="sum-pass">通过 {{ summary.pass }}</span>
        <span class="sum-warn">警告 {{ summary.warn }}</span>
        <span class="sum-fail">失败 {{ summary.fail }}</span>
        <span v-if="summary.skip">跳过 {{ summary.skip }}</span>
      </div>
    </div>

    <div v-if="running || report" class="steps">
      <div v-for="s in shownSteps" :key="s.id" class="step-card" :class="`st-${s.result}`">
        <div class="step-head" role="button" tabindex="0" :aria-expanded="expanded.has(s.id)"
          @keydown.enter.prevent="toggle(s.id)" @keydown.space.prevent="toggle(s.id)" @click="s.result !== 'pending' && s.result !== 'running' && toggle(s.id)">
          <span class="step-icon">
            <AppIcon :icon="ICONS[s.result as keyof typeof ICONS] || Circle" :size="16" />
          </span>
          <span class="step-title">{{ s.title }}</span>
          <span v-if="s.detail" class="step-detail">{{ s.detail }}</span>
          <span v-if="s.result === 'running'" class="step-ms active">检测中</span>
          <span v-else-if="s.result === 'pending'" class="step-ms">等待</span>
          <span v-else class="step-ms">{{ s.elapsed_ms }} ms</span>
        </div>
        <div v-if="s.reason && (s.id !== issue?.id || running || report?.cancelled)" class="step-reason">原因：{{ s.reason }}</div>
        <div v-if="s.suggestion && (s.id !== issue?.id || running || report?.cancelled)" class="step-sugg">
          <AppIcon :icon="Lightbulb" :size="13" />
          <span>{{ s.suggestion }}</span>
        </div>
        <template v-if="expanded.has(s.id)">
          <pre v-if="s.raw.length" class="step-raw">{{ s.raw.join("\n") }}</pre>
          <pre v-for="[cmd, lines] in s.collected" :key="cmd" class="step-raw collect">补充采集 {{ cmd }}
{{ lines.join("\n") }}</pre>
        </template>
      </div>
      <div v-if="running && !steps.length" class="empty">正在检测…</div>
    </div>
  </div>
  <UsecaseEditor v-model:show="editorShow" :mode="editorMode" :base-flow="editorBase" @saved="onEditorSaved" />
</template>

<style scoped>
.page-kicker { color: var(--brand-primary); font-size: 12px; font-weight: 600; margin-bottom: 6px; }
.diag { flex: 1; display: flex; flex-direction: column; padding: 18px 24px; min-width: 0; overflow-y: auto; }
.diag-head h2, .diag-head p, .result-heading p { margin:0; }
.diag-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 12px 20px; margin-bottom: 16px; }
h2 { font-size: 18px; }
.sub { color: var(--text-secondary); font-size: 13px; margin-top: 4px; }
.controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.empty { color: var(--text-tertiary); text-align: center; padding: 40px 0; }
.run-meta {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px 18px;
  margin: -7px 0 14px; font-size: 12px; color: var(--text-tertiary);
}
.meta-source { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 320px; }

.overall { padding: 12px 16px; border-radius: 10px; font-weight: 600; margin-bottom: 14px; }
.ov-pass { background: var(--status-success-soft); color: var(--status-success); }
.ov-warn { background: var(--status-warning-soft); color: var(--status-warning); }
.ov-fail { background: var(--status-danger-soft); color: var(--status-danger); }
.progress-area { margin-bottom: 12px; }
.progress-track { height: 4px; overflow: hidden; background: var(--border-subtle); border-radius: 2px; }
.progress-track span { display: block; height: 100%; background: var(--brand-primary); transition: width .2s ease; }
.progress-summary {
  display: flex; flex-wrap: wrap; gap: 6px 16px;
  margin-top: 7px; font-size: 12px; color: var(--text-secondary);
}
.sum-pass { color: var(--status-success); }
.sum-warn { color: var(--status-warning); }
.sum-fail { color: var(--status-danger); }

.steps { display: flex; flex-direction: column; gap: 10px; width: 100%; }
.step-card {
  border: 1px solid var(--border-default); border-radius: 10px;
  padding: 12px 16px; background: var(--surface-raised);
  border-left-width: 4px;
}
.st-pass { border-left-color: var(--status-success); }
.st-warn { border-left-color: var(--status-warning); }
.st-fail { border-left-color: var(--status-danger); }
.st-skip { border-left-color: var(--text-tertiary); opacity: 0.6; }
.st-running { border-left-color: var(--brand-primary); background: var(--brand-primary-soft); }
.st-pending { border-left-color: var(--border-default); opacity: .55; }

.step-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 10px; cursor: pointer; }
.step-icon { display: inline-flex; align-items: center; }
.st-pass .step-icon { color: var(--status-success); }
.st-warn .step-icon { color: var(--status-warning); }
.st-fail .step-icon { color: var(--status-danger); }
.st-running .step-icon { color: var(--brand-primary); }
.step-title { font-weight: 600; color: var(--text-primary); }
.step-detail { color: var(--text-secondary); font-size: 13px; }
.step-ms { margin-left: auto; color: var(--text-tertiary); font-size: 12px; }
.step-ms.active { color: var(--brand-primary); }
.step-reason { color: var(--status-danger); font-size: 13px; margin-top: 6px; }
.step-sugg {
  display: flex; align-items: flex-start; gap: 6px;
  color: var(--status-info); font-size: 13px; margin-top: 4px; line-height: 1.6;
}
.step-raw {
  background: var(--surface-base); border-radius: 6px;
  padding: 8px 10px; margin-top: 8px;
  font-family: Consolas, monospace; font-size: 12px;
  white-space: pre-wrap; word-break: break-all;
  color: var(--text-secondary);
}
.step-raw.collect { border-left: 3px solid var(--status-warning); }

@media (max-width: 720px) {
  .diag { padding: 14px 16px; }
  .step-detail { flex-basis: calc(100% - 25px); margin-left: 25px; }
}

.task-path { display: flex; align-items: center; gap: 18px; padding: 16px 18px; margin-bottom: 20px; background: var(--surface-raised); border: 1px solid var(--border-subtle); border-radius: 10px; color: var(--text-tertiary); font-size: 13px; }
.task-path span { display: flex; align-items: center; gap: 8px; }
.task-path i { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; background: var(--surface-hover); font-style: normal; }
.task-path .current { color: var(--brand-primary); font-weight: 600; }
.task-path .current i { background: var(--brand-primary-soft); }
.task-path .done { color: var(--status-success); }
.task-path > b { font-weight: normal; }
.run-target { padding: 12px 0; color: var(--text-secondary); font-size: 13px; }
.target-changed { display: block; margin-top: 8px; color: var(--status-warning); }
.priority { display: grid; gap: 4px; margin: 14px 0; padding: 12px 14px; border-radius: 8px; background: var(--surface-base); font-size: 13px; overflow-wrap: anywhere; }
.priority span, .review-options small { color: var(--text-secondary); }
.review-options { display:flex; align-items:center; flex-wrap:wrap; gap: 6px 18px; padding-top: 14px; }
.result-pass .result-heading > :first-child { color: var(--status-success); }
.result-fail .result-heading > :first-child { color: var(--status-danger); }
.plan-list { display:grid; grid-template-columns:repeat(auto-fit, minmax(174px,1fr)); gap: 1px; background: var(--border-subtle); border: 1px solid var(--border-subtle); border-radius: 10px; margin: 0 0 16px; padding: 0; overflow: auto; list-style:none; flex-shrink:0; max-height: 34vh; }
.plan-list li { display:flex; gap:10px; padding:14px; align-items:center; background: var(--surface-raised); font-size:13px; overflow-wrap:anywhere; }
.plan-list b { color:var(--brand-primary); font-variant-numeric:tabular-nums; }
.result-review { border: 1px solid var(--border-default); border-left: 4px solid var(--status-warning); background: var(--surface-raised); border-radius: 10px; padding: 20px; margin: 4px 0 18px; }
.result-pass { border-left-color: var(--status-success); }
.result-fail { border-left-color: var(--status-danger); }
.result-heading { display: flex; align-items: center; gap: 12px; }
.result-heading h3 { margin: 0 0 4px; font-size: 17px; }
.result-heading p, .result-next { color: var(--text-secondary); font-size: 13px; }
.result-next { margin: 14px 0; }
.result-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.check-plan { border: 1px solid var(--border-subtle); border-radius: 10px; padding: 16px; background: var(--surface-raised); }
.check-plan summary { cursor: pointer; color: var(--text-secondary); font-size: 13px; }
.check-plan[open] summary { margin-bottom: 16px; }
@media (max-width: 850px) { .task-path { gap: 8px; padding: 12px; font-size: 12px; } }
</style>
