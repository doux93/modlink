<script setup lang="ts">
import {
  NButton, NModal, useDialog,
  NCheckbox,
  NPopconfirm,
  NInput,
  NTag,
  NTooltip,
  useMessage,
} from "naive-ui";
import { ref, nextTick, onDeactivated, computed, onMounted, onBeforeUnmount, watch } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { X, Cable, FileText, AlertTriangle, Pause, Play, Search, SlidersHorizontal } from "@lucide/vue";
import CompareSend from "../components/console/CompareSend.vue";
import { useConsoleSession } from "../composables/useConsoleSession";
import { newFilter } from "../utils/consoleFrames";
import EmptyState from "../components/EmptyState.vue";
import { useWorkspace } from "../composables/useWorkspace";
import AppIcon from "../components/AppIcon.vue";
import QuickCommandPanel from "../components/console/QuickCommandPanel.vue";
import TerminalLog from "../components/console/TerminalLog.vue";
import { useSerialStore } from "../stores/serial";
import { argumentHint, commandGuide, completions } from "../services/commandGuide";
import CommandLibrary from "../components/CommandLibrary.vue";
import DeviceReadings from "../components/console/DeviceReadings.vue";
import StartDesk from "../components/console/StartDesk.vue";
import { useUiPrefs } from "../composables/useUiPrefs";
import { useConsoleLayout } from "../composables/useConsoleLayout";
import { useAsyncAction } from "../composables/useAsyncAction";

const store = useSerialStore();
const message = useMessage();
const { connectDevice, commandRequest } = useWorkspace();
const { activeView } = useUiPrefs();
const visibleSessionCount = computed(() => store.deviceGroups.length + store.standaloneSessions.length);

onMounted(() => store.init());

async function closeTab(port: string) {
  try {
    await store.closeSession(port);
  } catch (e) {
    message.error(String(e));
  }
}

const {
  workspace: ws, sessionKey, devices, options, compare, secondary, secondaryKey,
  snapshot, freeze, source, displayedFrames, logFrames, filtered,
} = useConsoleSession();
const searchInput = ref<InstanceType<typeof NInput>>();
function clearLogPane() {
  if (secondary.value && !snapshot.value) store.framesByPort[secondary.value] = [];
}
async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    message.success("已复制");
  } catch { message.error("剪贴板不可用，请选中文字后按 Ctrl+C"); }
}
function shortcut(e: KeyboardEvent) {
  if (activeView.value !== "console" || e.defaultPrevented || e.isComposing || e.keyCode === 229 ||
      !e.ctrlKey || e.altKey || document.querySelector(".n-modal, .n-drawer, .n-dialog")) return;
  const key = e.key.toLowerCase();
  if (key === "k" && !e.shiftKey) guideOpen.value = true;
  else if (key === "f" && searchInput.value) { searchInput.value?.focus(); searchInput.value?.select(); }
  else if (e.shiftKey && key === "p" && store.activePort) { if (!e.repeat) freeze(); }
  else if (/^[1-9]$/.test(key) && devices.value[Number(key) - 1]) store.activePort = devices.value[Number(key) - 1].port;
  else if (e.shiftKey && key === "c") {
    const selection = window.getSelection();
    if (!selection?.toString() || !selection.anchorNode?.parentElement?.closest(".terminal")) return;
    void copy(selection.toString());
  } else return;
  e.preventDefault();
}
onMounted(() => window.addEventListener("keydown", shortcut));
onBeforeUnmount(() => window.removeEventListener("keydown", shortcut));

const { busy: savingLog, error: logSaveError, run: saveLogAction } = useAsyncAction("保存日志失败", (error) => message.error(error));
function savePortLog(port: string, previous = false, matches = false) {
  return saveLogAction(async () => {
    const snapshot = previous ? store.previousLog : store.sessions.find(s => s.port === port);
    if (!snapshot) throw new Error("未找到该次会话");
    const frames = matches ? displayedFrames.value : "frames" in snapshot ? snapshot.frames : store.framesByPort[port] ?? [];
    const target = { port: snapshot.port, sessionGeneration: snapshot.generation };
    const path = await saveDialog({
      defaultPath: `modulink_${target.port}_${Date.now()}.log`,
      filters: [{ name: "日志", extensions: ["log", "txt"] }],
    });
    if (!path) return;
    if (matches || "frames" in snapshot || !snapshot.connected || !store.sessions.includes(snapshot)) {
      if (!frames.length) throw new Error("没有可保存的缓存日志");
      const content = frames.map(f => `[${f.ts}] ${f.dir === "tx" ? ">>" : "<<"} ${f.hex ?? f.text}\n`).join("");
      await invoke("save_text_file", { path, content });
      message.success(`${target.port} 已保存缓存中的 ${frames.length} 帧`);
    } else {
      const count = await invoke<number>("export_session_log", { port, sessionGeneration: target.sessionGeneration, path });
      message.success(`${target.port} 已保存 ${count} 帧`);
    }
  });
}
function saveLogPane() {
  const port = secondary.value;
  if (port) return savePortLog(port);
}
async function closeGroup(id: string) {
  try { await store.closeDeviceGroup(id); }
  catch (error) { message.error(String(error)); }
}

const { bodyEl, quickVisible, quickFloating, quickWidth, logWidth, toggleQuick, closeQuick, startDrag } = useConsoleLayout(
  computed(() => !!secondary.value),
  computed(() => store.quickCmds?.groups.some((group) => group.items.length > 0) ?? false),
);

// ---------------- 输出区 ----------------
/** 终端字号三档（持久化到 useUiPrefs） */
const { fontSize } = useUiPrefs();
const FONT_SIZES = [12, 13, 15];
function cycleFont() {
  const i = FONT_SIZES.indexOf(fontSize.value);
  fontSize.value = FONT_SIZES[(i + 1) % FONT_SIZES.length];
}
function saveLog() { return savePortLog(store.activePort); }

// ---------------- 发送区 ----------------
const input = computed({ get: () => ws.value.input, set: value => { ws.value.input = value; } });
const connected = computed(() => store.activeSession?.connected ?? false);

const catalog = computed(() => commandGuide(store.knowledge, store.activeProfile));
const guideOpen = ref(false);
const dialog = useDialog();
const editor = ref<InstanceType<typeof NInput>>();
const focused = ref(false), composing = ref(false), dismissed = ref(false), choice = ref(0);
const query = computed(() => ws.value.sendHex || composing.value || /[\r\n]/.test(input.value)
  ? "" : input.value.trim().toUpperCase().split(/[=?]/)[0]);
const docHint = computed(() => query.value.length >= 3
  ? catalog.value.find(c => c.cmd === query.value) : undefined);
const parameter = computed(() => argumentHint(docHint.value, input.value));
const suggestions = computed(() => !focused.value || !connected.value || !query.value || dismissed.value
  ? [] : completions(catalog.value, input.value));
watch(suggestions, () => { choice.value = 0; });
watch(input, () => { dismissed.value = false; });
function resetEditor() {
  focused.value = composing.value = guideOpen.value = false;
}
watch(sessionKey, resetEditor);
onDeactivated(resetEditor);
function fillCommand(cmd: string) {
  const key = sessionKey.value, revision = ws.value.revision, hex = ws.value.sendHex;
  function apply() {
    if (key !== sessionKey.value || !connected.value || store.activeSession?.closing ||
        activeView.value !== "console" || revision !== ws.value.revision || hex !== ws.value.sendHex) {
      message.warning("设备或草稿已变化，请重新选择指令");
      return;
    }
    ws.value.sendHex = false;
    ws.value.historyIndex = -1;
    input.value = cmd;
    void nextTick(() => { dismissed.value = true; editor.value?.focus(); });
  }
  if (input.value && (input.value !== cmd || hex)) {
    dialog.warning({ title:"替换当前草稿？", content:`将 ${cmd} 填入 ${store.activePort} 的文本输入框。不会自动发送。`,
      positiveText:"替换草稿", negativeText:"保留原文", onPositiveClick:apply });
  } else apply();
}
watch([commandRequest, activeView], ([request, view]) => {
  if (!request || view !== "console") return;
  commandRequest.value = undefined;
  const s = store.activeSession;
  if (s?.port !== request.port || s.generation !== request.generation) {
    message.warning("连接已变化，请重新选择指令");
    return;
  }
  fillCommand(request.command);
}, { immediate:true, flush:"post" });
function complete(i: number) {
  const item = suggestions.value[i];
  if (!item) return;
  ws.value.historyIndex = -1;
  input.value = item.insert;
  void nextTick(() => { dismissed.value = true; editor.value?.focus(); });
}

const pending = ref(new Set<string>());
const sending = computed(() => pending.value.has(sessionKey.value));
watch(input, () => { ws.value.revision++; }, { flush: "sync" });
async function send() {
  const data = input.value;
  if (!data.trim() || !connected.value || sending.value) return;
  const key = sessionKey.value;
  const state = ws.value;
  const submitted = state.revision;
  pending.value.add(key);
  try {
    await store.write(data, state.sendHex, state.appendNewline);
    if (state.history[0] !== data) state.history.unshift(data);
    if (state.history.length > 50) state.history.pop();
    if (state.revision === submitted) {
      state.historyIndex = -1;
      state.input = "";
    }
  } catch (e) {
    message.error(String(e));
  } finally { pending.value.delete(key); }
}

function onKey(e: KeyboardEvent) {
  if (composing.value || e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey) return;
  const count = suggestions.value.length;
  if (count && !e.shiftKey) {
    if (e.key === "Escape") { e.preventDefault(); dismissed.value = true; return; }
    if (e.key === "Tab" && !e.altKey) { e.preventDefault(); complete(choice.value); return; }
    if (e.altKey && ["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      choice.value = (choice.value + count + (e.key === "ArrowDown" ? 1 : -1)) % count;
      return;
    }
  }
  if (e.altKey) return;
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    if (!e.repeat) void send();
  } else if (["ArrowUp", "ArrowDown"].includes(e.key) && !e.shiftKey && !input.value.includes("\n")) {
    const state = ws.value;
    if (!state.history.length || (e.key === "ArrowDown" && state.historyIndex < 0)) return;
    e.preventDefault();
    if (state.historyIndex < 0) state.draft = state.input;
    const step = e.key === "ArrowUp" ? 1 : -1;
    state.historyIndex = Math.max(-1, Math.min(state.history.length - 1, state.historyIndex + step));
    state.input = state.historyIndex < 0 ? state.draft : state.history[state.historyIndex];
  }
}
</script>

<template>
  <div class="console">
    <header class="workspace-heading">
      <DeviceReadings v-if="connected" @fill="fillCommand" />
      <h2 v-else>串口控制台</h2>
      <n-modal v-model:show="guideOpen" preset="card" title="AT 指令速查" style="width:min(680px,92vw)">
        <CommandLibrary v-if="guideOpen" popup :initial="query.startsWith('AT') ? query : ''" @close="guideOpen=false" />
      </n-modal>
      <div class="heading-actions">
        <n-button size="small" secondary title="Ctrl + K" @click="guideOpen=true">查指令</n-button>
        <n-tooltip trigger="hover">
          <template #trigger><n-button size="small" quaternary aria-label="快捷键说明">快捷键</n-button></template>
          <div>Ctrl + K　查指令<br />Tab　补全指令<br />Alt + ↑↓　选择候选<br />Esc　收起候选<br />Ctrl + F　搜索日志<br />Ctrl + Shift + P　暂停或继续显示<br />Ctrl + Shift + C　复制选中日志<br />Ctrl + 1 ~ 9　切换在线设备<br />Shift + Enter　输入换行</div>
        </n-tooltip>
        <n-button size="small" quaternary :aria-expanded="quickVisible" aria-controls="console-quick-panel" @click="toggleQuick">{{ quickVisible ? '收起快捷指令' : '展开快捷指令' }}</n-button>
        <n-button size="small" secondary :disabled="!connected" @click="activeView = 'diag'">诊断当前设备</n-button>
      </div>
    </header>
    <div v-if="store.activePort" class="toolbar" aria-label="终端显示设置">
      <n-input ref="searchInput" v-model:value="ws.filter.keyword" size="small" placeholder="过滤关键词…" title="Ctrl+F" clearable class="search">
        <template #prefix><AppIcon :icon="Search" :size="14" /></template>
      </n-input>
      <n-button size="small" :type="ws.advanced || filtered ? 'primary' : 'default'" :aria-expanded="ws.advanced" quaternary @click="ws.advanced = !ws.advanced">
        <template #icon><AppIcon :icon="SlidersHorizontal" :size="15" /></template>筛选
      </n-button>
      <n-button size="small" :type="snapshot ? 'warning' : 'default'" :disabled="!store.activePort" secondary title="暂停显示，仍会接收数据 · Ctrl+Shift+P" @click="freeze">
        <template #icon><AppIcon :icon="snapshot ? Play : Pause" :size="14" /></template>{{ snapshot ? "继续" : "暂停" }}
      </n-button>
      <n-checkbox v-model:checked="ws.showTime" size="small">时间戳</n-checkbox>
      <n-checkbox v-model:checked="ws.showHex" size="small">Hex</n-checkbox>
      <n-checkbox v-model:checked="ws.autoScroll" size="small">自动滚动</n-checkbox>
      <n-tooltip trigger="hover">
        <template #trigger>
          <n-button size="small" quaternary @click="cycleFont">A{{ fontSize }}</n-button>
        </template>
        切换终端字号
      </n-tooltip>
      <n-button size="small" quaternary :disabled="!store.activePort" title="保存当前会话全部可用日志，导出筛选结果请点筛选" :loading="savingLog" @click="saveLog">
        保存日志
      </n-button>
      <n-button v-if="store.previousLog" size="small" quaternary :loading="savingLog" @click="savePortLog(store.previousLog.port, true)">
        导出上次 {{ store.previousLog.port }}
      </n-button>
      <n-popconfirm :key="sessionKey" @positive-click="store.clear()">
        <template #trigger><n-button size="small" quaternary :disabled="!store.activeFrames.length || !!snapshot">清屏</n-button></template>
        清除 {{ store.activePort }} 的全部显示缓存？断线后将无法再导出这些行。
      </n-popconfirm>
    </div>

    <div v-if="store.activePort && ws.advanced" class="filters">
      <select v-model="ws.filter.kind" aria-label="消息类型">
        <option value="">全部消息</option><option value="rx">接收 RX</option><option value="tx">发送 TX</option>
        <option value="urc">主动上报</option><option value="error">异常</option><option value="final">结束码</option>
      </select>
      <n-input v-model:value="ws.filter.exclude" placeholder="排除关键词" size="small" clearable style="width: 132px" />
      <label>从 <input v-model="ws.filter.from" type="time" step="1" aria-label="开始时间" /></label>
      <label>至 <input v-model="ws.filter.to" type="time" step="1" aria-label="结束时间" /></label>
      <n-button size="tiny" quaternary @click="ws.filter = newFilter()">重置</n-button>
      <n-button size="tiny" secondary :disabled="!displayedFrames.length" :loading="savingLog" @click="savePortLog(store.activePort, false, true)">导出主窗 {{ displayedFrames.length }} 行</n-button>
    </div>
    <!-- 会话页签（多路串口：设备组在前，独立会话在后） -->
    <div v-if="visibleSessionCount > 1" class="session-tabs">
      <div
        v-for="g in store.deviceGroups"
        :key="g.id"
        class="session-tab group-tab"
        :class="{ active: g.atPort === store.activePort }"
        @click="store.activePort = g.atPort"
      >
        <span class="dot" :class="{ on: store.sessions.find((s) => s.port === g.atPort)?.connected }" />
        <AppIcon :icon="Cable" :size="14" />
        {{ g.name }}
        <small>{{ g.name === g.atPort ? "" : g.atPort }}{{ g.logPort ? " + " + g.logPort : "" }}</small>
        <button type="button" class="tab-close" :disabled="g.closing" :aria-label="`关闭设备 ${g.name}`" @click.stop="closeGroup(g.id)">
          <AppIcon :icon="X" :size="12" />
        </button>
      </div>
      <div
        v-for="s in store.standaloneSessions"
        :key="s.port"
        class="session-tab"
        :class="{ active: s.port === store.activePort }"
        @click="store.activePort = s.port"
      >
        <span class="dot" :class="{ on: s.connected }" />
        {{ s.port }} <small>@{{ s.baud }}</small>
        <button type="button" class="tab-close" :disabled="s.closing" :aria-label="`关闭串口 ${s.port}`" @click.stop="closeTab(s.port)">
          <AppIcon :icon="X" :size="12" />
        </button>
      </div>
      <select v-if="options.length && connected" v-model="compare" class="compare" aria-label="并排对比">
        <option value="">{{ store.activeDeviceGroup?.logPort ? "显示日志口" : "并排对比" }}</option>
        <option v-for="s in options" :key="s.port" :value="s.port">对比 {{ s.port }}</option>
      </select>
    </div>

    <div ref="bodyEl" class="body">
      <!-- 输出 + 输入 -->
      <section class="io">
        <div v-if="secondary" class="main-head">
          <span class="dot" :class="{ on: connected }" />
          <b>AT {{ store.activePort }}</b>
          <span>{{ store.activeSession?.baud }} bps</span>
          <span v-if="compare" class="peer-hint">普通发送仅至 {{ store.activePort }}</span>
        </div>
        <template v-if="!store.activePort">
          <StartDesk />
          <n-button v-if="store.previousLog" :loading="savingLog"
            @click="savePortLog(store.previousLog.port, true)">导出上次 {{ store.previousLog.port }}</n-button>
        </template>
        <EmptyState v-else-if="!connected && !store.activeFrames.length" class="connection-empty" :icon="Cable"
          title="当前设备已断开" description="请核对设备与波特率，重新连接后可继续调试。"
          action-label="连接设备" @action="connectDevice" />
        <TerminalLog v-else
          :frames="displayedFrames"
          :source-key="`${store.activePort}:${store.activeSession?.generation ?? 0}`"
          :keyword="ws.filter.keyword" @copy="copy" @unfollow="ws.autoScroll = false"
          :font-size="fontSize"
          :show-time="ws.showTime"
          :show-hex="ws.showHex"
          :auto-scroll="ws.autoScroll"
          :error-codes="store.activeErrorCodes"
          :urc-patterns="store.activeProfile?.urc_patterns ?? []"
          :empty-message="filtered ? '没有匹配过滤条件的行' : store.sessions.length ? '等待数据…' : '点击「连接设备」开始调试'"
        />
        <div v-if="store.activePort" class="statusbar">
          <span title="本次软件运行中所有端口的累计接收量">总 RX <b>{{ store.rxBytes.toLocaleString() }}</b> B</span>
          <span title="本次软件运行中所有端口的累计发送量">总 TX <b>{{ store.txBytes.toLocaleString() }}</b> B</span>
          <span v-if="snapshot" class="paused">已暂停显示</span>
          <span><b>{{ store.activePort }}</b> {{ filtered ? displayedFrames.length + " / " : "" }}{{ source.length.toLocaleString() }} 行</span>
          <button v-if="!ws.autoScroll && store.activePort" class="latest" @click="ws.autoScroll = true">↓ 回到底部</button>
          <span v-if="store.activeProfile" class="kb-hint">
            {{ store.activeProfile.id === 'generic' ? '通用指令集' : '型号' }}: {{ store.activeProfile.name }}
          </span>
          <span v-if="logSaveError" class="err" role="alert">{{ logSaveError }}；可重试保存。</span>
          <span v-if="store.lastError" class="err">
            <AppIcon :icon="AlertTriangle" :size="13" />
            {{ store.lastError }}
          </span>
        </div>
        <div v-if="store.activePort && docHint" class="doc-hint">
          <span class="doc-cmd">{{ docHint.syntax || docHint.cmd }}</span>
          <b v-if="parameter">{{ parameter }}</b>
          <n-tag v-if="docHint.risk !== 'none'" size="tiny" type="error" :bordered="false">
            <AppIcon :icon="AlertTriangle" :size="11" />
            高危: {{ docHint.risk }}
          </n-tag>
          <span class="doc-text">{{ docHint.doc }}</span>
        </div>
        <div v-if="store.activePort" class="input-bar">
          <n-input
            ref="editor" v-model:value="input" @focus="focused=true" @blur="focused=false;composing=false"
            @compositionstart="composing=true" @compositionend="composing=false"
            type="textarea"
            :rows="2"
            :placeholder="ws.sendHex ? '输入 Hex，如 1A 2B 3C' : '输入 AT 指令，Enter 发送，↑↓ 历史'"
            :key="sessionKey" @keydown="onKey" @input="ws.historyIndex = -1"
          />
          <div class="input-side">
            <n-checkbox v-model:checked="ws.sendHex" size="small">Hex</n-checkbox>
            <n-checkbox v-model:checked="ws.appendNewline" size="small">回车换行</n-checkbox>
            <CompareSend v-if="compare" :peer="compare" :text="input" :enabled="connected && !sending && !ws.sendHex && ws.appendNewline" />
            <n-button type="primary" :disabled="!connected || sending" :loading="sending" @click="send">发送</n-button>
          </div>
          <div v-if="suggestions.length" class="suggest">
            <div>Tab 补全　Alt + ↑↓ 选择　Esc 收起</div>
            <button v-for="(item,i) in suggestions" :key="item.cmd" tabindex="-1" :aria-pressed="choice===i"
              @mousedown.prevent @click="complete(i)">
              <b>{{ item.insert }}</b><span>{{ item.doc }}</span><strong v-if="item.risk!=='none'">注意风险</strong>
            </button>
          </div>
        </div>
      </section>

      <!-- 日志口分屏（设备组激活且绑定了日志口时显示，宽度可拖） -->
      <div
        v-if="secondary"
        class="splitter"
        @mousedown="startDrag('log', $event)"
      />
      <section
        v-if="secondary"
        class="logpane"
        :style="{ width: logWidth + 'px' }"
      >
        <div class="logpane-head">
          <b>
            <AppIcon :icon="FileText" :size="14" />
            {{ compare ? "对比" : "日志口" }} {{ secondary }}
          </b>
          <div class="logpane-ops">
            <n-checkbox v-model:checked="ws.logAutoScroll" size="small">滚动</n-checkbox>
            <n-button size="tiny" quaternary :loading="savingLog" @click="saveLogPane">保存</n-button>
            <n-popconfirm :key="secondaryKey" @positive-click="clearLogPane">
              <template #trigger><n-button size="tiny" quaternary :disabled="!!snapshot || !store.framesByPort[secondary]?.length">清屏</n-button></template>
              清除 {{ secondary }} 的全部显示缓存？
            </n-popconfirm>
          </div>
        </div>
        <TerminalLog
          :frames="logFrames"
          :source-key="secondaryKey" :keyword="ws.filter.keyword" :show-time="ws.showTime" :show-hex="ws.showHex"
          @copy="copy" @unfollow="ws.logAutoScroll = false"
          :auto-scroll="ws.logAutoScroll"
          :font-size="fontSize" :plain="!compare"
          :empty-message="filtered ? '没有匹配过滤条件的行' : '等待数据…'"
        />
      </section>

      <!-- 快捷指令面板（宽度可拖） -->
      <div v-show="quickVisible && !quickFloating" class="splitter" @mousedown="startDrag('quick', $event)" />
      <QuickCommandPanel id="console-quick-panel" v-show="quickVisible" :floating="quickFloating" :style="{ width: quickWidth + 'px' }" @close="closeQuick" />
    </div>




  </div>
</template>

<style scoped>
.connection-empty { flex: 1; overflow-y:auto; justify-content:safe center; min-height:0; background: radial-gradient(ellipse at 50% 20%,var(--brand-primary-soft),transparent 58%),var(--surface-raised); border: 1px solid var(--border-subtle); border-radius: 12px; }
.connection-empty :deep(.empty-title) { font-size:19px; margin: 4px 0; }
.connection-empty :deep(.empty-desc) { max-width: 380px; margin: 0 0 10px; line-height:1.8; }
.input-bar { position:relative; }
.suggest { position:absolute; bottom:calc(100% + 5px); left:0; width:min(100%,540px); z-index:4; padding:5px; border:1px solid var(--border-default); border-radius:10px; background:var(--surface-raised); box-shadow:0 6px 20px #00142c1a; box-sizing:border-box; }
.suggest div { padding:3px 9px; font-size:12px; color:var(--text-secondary); }
.suggest button { display:flex; align-items:center; gap:8px; width:100%; padding:6px 9px; font:inherit; text-align:left; background:transparent; color:var(--text-primary); border:0; border-radius:5px; cursor:pointer; }
.suggest button:hover,.suggest button[aria-pressed=true] { background:var(--brand-primary-soft); }
.suggest b { color:var(--brand-primary); font:600 13px Consolas,monospace; min-width:94px; }
.suggest strong { color:var(--status-danger); flex:none; font-size:12px; }
.suggest span,.suggest b { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.suggest span { font-size:12px; }
.input-bar { background:var(--surface-raised); padding:7px; border-radius:10px; border:1px solid var(--border-subtle); }
.input-bar:focus-within { border-color:var(--brand-primary); }
.input-side { min-width:86px; }
.input-side :deep(.n-button) { border-radius:6px; }
.console { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; }
.toolbar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 14px;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--surface-raised);
}
.toolbar > :not(.spacer) { flex-shrink: 0; }

.session-tabs {
  display: flex; gap: 4px; padding: 6px 12px 0; overflow-x: auto; overflow-y: hidden;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--surface-raised);
}
.session-tab {
  display: flex; align-items: center; gap: 7px; padding: 6px 12px;
  border-radius: 8px 8px 0 0; cursor: pointer; font-size: 13px;
  background: var(--surface-hover); color: var(--text-secondary);
  user-select: none; flex-shrink: 0;
}
.session-tab.active {
  background: var(--brand-primary-soft);
  color: var(--brand-primary);
  font-weight: 600;
}
.session-tab small { color: var(--text-secondary); font-weight: 400; }
.dot { width: 7px; height: 7px; border-radius: 50%; background: var(--text-tertiary); }
.dot.on { background: var(--status-success); box-shadow: 0 0 5px var(--status-success); }
.tab-close { background: transparent; border: 0; cursor: pointer; color: var(--text-tertiary); padding: 0 2px; display: inline-flex; }
.tab-close:disabled { opacity: 0.5; cursor: wait; }
.tab-close:hover { opacity: 1; color: var(--status-danger); }

.body { position: relative; flex: 1; display: flex; min-height: 0; }
.io { flex: 1; display: flex; flex-direction: column; min-width: 0; padding: 10px 12px; gap: 8px; }

.statusbar {
  display: flex; flex-wrap: wrap; gap: 4px 18px;
  font-size: 12px; color: var(--text-tertiary); padding: 0 4px;
}
.statusbar b { color: var(--brand-primary); }
.statusbar .err { color: var(--status-danger); display: inline-flex; align-items: center; gap: 4px; max-width: 100%; overflow-wrap: anywhere; }
.kb-hint { color: var(--text-secondary); }

.doc-hint {
  display: flex; flex-wrap: wrap; align-items: flex-start; gap: 6px 8px; padding: 8px 10px;
  border-radius: 6px; background: var(--brand-primary-soft);
  font-size: 12px; line-height: 1.5;
  color: var(--text-primary); max-height: 140px; overflow-y: auto; flex-shrink: 0;
}
.doc-cmd {
  flex: 1 1 480px; min-width: 0; font-family: Consolas, monospace; color: var(--brand-primary);
  white-space: normal; overflow-wrap: anywhere;
}
.doc-text {
  flex: 1 0 100%; min-width: 0; color: var(--text-secondary);
  white-space: normal; overflow-wrap: anywhere;
}

.input-bar { display: flex; gap: 10px; align-items: stretch; flex-shrink: 0; }
.input-bar > :first-child { flex: 1; }
.input-side { display: flex; flex-direction: column; justify-content: space-between; gap: 4px; }

.splitter {
  width: 5px; flex-shrink: 0; cursor: col-resize; border-radius: 2px;
  transition: background 0.15s;
}
.splitter:hover, .splitter:active { background: var(--brand-primary); }


.logpane {
  min-width: 200px; flex-shrink: 0; display: flex; flex-direction: column;
  padding: 10px 6px 10px 4px; gap: 8px;
}
.main-head, .logpane-head { min-height: 22px; }
.main-head { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--text-secondary); }
.main-head b { color: var(--text-primary); font-size: 13px; }
.peer-hint { margin-left: auto; color: var(--brand-primary); }
.logpane-head {
  display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px;
  font-size: 13px; color: var(--text-primary);
}
.logpane-head b { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; white-space: nowrap; }
.logpane-ops { display: flex; align-items: center; gap: 6px; flex-shrink: 0; margin-left: auto; white-space: nowrap; }

/* === 工具类（替代 inline style） === */

.workspace-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 40px; padding: 6px 14px; flex-shrink: 0; }
.workspace-heading h2 { font-size: 14px; line-height: 24px; margin: 0; font-weight: 600; }
.heading-actions { display: flex; flex:none; align-items: center; gap: 4px; }
.toolbar { padding: 6px 14px; background: transparent; gap: 6px 10px; flex-shrink: 0; }
 .toolbar .search { flex: 1 1 130px; min-width: 118px; max-width: 340px; }
.toolbar { gap: 5px 8px; }
.filters { display: flex; align-items: center; gap: 6px 10px; flex-wrap: wrap; padding: 7px 14px; background: var(--surface-raised); font-size: 12px; }
.filters label { white-space: nowrap; }
.filters input, select { font: inherit; color: var(--text-primary); background: var(--surface-raised); border: 1px solid var(--border-default); border-radius: 6px; min-height: 28px; padding: 0 6px; }
:global([data-theme="dark"] .filters input) { color-scheme: dark; }
.compare { margin: 0 2px 5px auto; font-size: 12px; }
.session-tabs { flex-shrink: 0; }
.latest { background: transparent; border: 0; padding: 0; color: var(--brand-primary); cursor: pointer; }
.paused { color: var(--status-warning); }
.input-bar :deep(textarea) { font-family: Consolas, monospace; }
.io .statusbar { gap: 3px 12px; color: var(--text-secondary); }
.io .doc-hint { max-height: min(16vh, 140px); }
.body { padding: 4px 8px 8px; }
.io { padding: 10px 8px; }
</style>
