<script setup lang="ts">
import { computed, markRaw, ref, watch } from "vue";
import { NButton, NCheckbox, NInput, NModal, NSelect, useMessage } from "naive-ui";
import { useSerialStore } from "../stores/serial";
import { portRole, portKey, loadPort, rememberPort, validBaud } from "../utils/portPreferences";
import { rememberProject, matchProject, forgetProjects } from "../services/recentProjects";
import { useWorkspace } from "../composables/useWorkspace";

const store = useSerialStore();
const message = useMessage();
const { connectionOpen, project } = useWorkspace();
const port = ref<string | null>(null);
const baud = ref(115200);
const name = ref("");
const logPort = ref<string | null>(null);
const logBaud = ref(921600);
const advanced = ref(false);
const busy = ref(false);
const refreshing = ref(false);
const error = ref("");
const availablePorts = computed(() => store.ports.map((p) => ({
  label: `${p.name}${p.description ? ` · ${p.description}` : ""}`,
  value: p.name,
  disabled: store.sessions.some((s) => s.port === p.name && s.connected) || store.deviceGroups.some((g) => g.logPort === p.name),
})));
const reconnectingGroup = computed(() => store.deviceGroups.find((g) => g.atPort === port.value));
const logOptions = computed(() => availablePorts.value.filter((p) => p.value !== port.value && !store.sessions.some((s) => s.port === p.value)));
const selected = computed(() => store.ports.find(p => p.name === port.value));
const remembered = ref(false);
const role = computed(() => selected.value && portRole(selected.value));
const suggested = computed(() => store.ports.filter(p =>
  logOptions.value.some(o => !o.disabled && o.value === p.name) && portRole(p) === "log"));
function restore() {
  const saved = selected.value && loadPort(selected.value);
  const session = store.sessions.find(s => s.port === port.value);
  remembered.value = !!saved;
  baud.value = session?.baud ?? saved?.baud ?? 115200;
  name.value = reconnectingGroup.value?.name ?? saved?.name ?? "";
  logBaud.value = saved?.logBaud ?? 921600;
  const prior = store.ports.find(p => portKey(p) === saved?.logKey);
  logPort.value = logOptions.value.find(o => !o.disabled && o.value === prior?.name)?.value ?? null;
  advanced.value = !!logPort.value;
}
function forget() {
  if (selected.value) { forgetProjects(selected.value); rememberPort(selected.value, null); }
  project.value = undefined;
  restore();
}
const canConnect = computed(() => store.listening && !!port.value && availablePorts.value.some((p) => p.value === port.value && !p.disabled)
  && validBaud(baud.value) && (!advanced.value || !logPort.value || (logPort.value !== port.value
    && logOptions.value.some((p) => p.value === logPort.value && !p.disabled) && validBaud(logBaud.value))));
async function refresh(initial = false) {
  refreshing.value = true;
  error.value = "";
  try {
    await store.refreshPorts();
    const free = store.ports.filter(p => availablePorts.value.some(o => o.value === p.name && !o.disabled));
    if (project.value) {
      const saved = project.value;
      const { at, log } = matchProject(saved, free);
      port.value = at?.name ?? null;
      if (!at) {
        error.value = `${saved.port} 未找到、已占用或设备信息已变化。请重新选择串口。`;
        return;
      }
      baud.value = saved.baud;
      name.value = saved.label;
      logPort.value = log && logOptions.value.some(o => !o.disabled && o.value === log.name) ? log.name : null;
      logBaud.value = saved.logBaud;
      advanced.value = !!saved.log;
      if (saved.log && !logPort.value) error.value = `日志口 ${saved.log} 不可用，请核对后继续。`;
      project.value = undefined;
      return;
    }
    const current = free.find(p => p.name === port.value);
    if (initial || !current) {
      const preferred = current && (loadPort(current) || store.sessions.some(s => s.port === current.name));
      const choice = preferred ? current : free.find(p => portRole(p) === "at")
        ?? free.find(p => loadPort(p)) ?? free.find(p => portRole(p) !== "log");
      port.value = choice?.name ?? null;
      restore();
    } else if (logPort.value && !logOptions.value.some(o => o.value === logPort.value && !o.disabled)) {
      logPort.value = null;
    }
  } catch (e) { error.value = `无法刷新串口：${e}`; }
  finally { refreshing.value = false; }
}
watch(connectionOpen, (open) => {
  if (!open) { project.value = undefined; return; }
  name.value = ""; logPort.value = null; advanced.value = false;
  baud.value = store.baud; logBaud.value = 921600;
  refreshing.value = true;
  port.value = store.selPort || null;
  void refresh(true);
}, { immediate: true });
watch(port, () => { if (!refreshing.value) { project.value = undefined; error.value = ""; } restore(); }, { flush: "sync" });

async function connect() {
  if (!canConnect.value || busy.value || !port.value) return;
  const targetPort = port.value;
  busy.value = true; error.value = "";
  try {
    store.baud = baud.value; store.selPort = targetPort; store.lastError = "";
    if (reconnectingGroup.value) {
      const group = reconnectingGroup.value;
      const log = store.sessions.find(s => s.port === group.logPort);
      await store.openSession(targetPort);
      if (name.value.trim()) group.name = name.value.trim();
      if (log && !log.connected && store.sessions.includes(log)) {
        try { await store.openPort(log.port, log.baud, ""); }
        catch (e) { store.lastError = `日志口 ${log.port} 重连失败：${e}`; }
      }
    } else if (name.value.trim() || (advanced.value && logPort.value)) {
      if (store.sessions.some((s) => s.port === targetPort && !s.connected)) await store.closeSession(targetPort);
      await store.createDeviceGroup(name.value.trim(), targetPort, baud.value, advanced.value ? logPort.value || "" : "", logBaud.value);
    } else {
      await store.openSession(targetPort);
    }
    if (!store.sessions.some(s => s.port === targetPort && s.connected)) {
      throw new Error(store.lastError || "打开期间设备已断开");
    }
    const group = store.deviceGroups.find(g => g.atPort === targetPort);
    const log = store.ports.find(p => p.name === group?.logPort);
    if (selected.value) rememberPort(selected.value, {
      baud: baud.value, name: name.value.trim(), logKey: log ? portKey(log) : "",
      logBaud: store.sessions.find(s => s.port === log?.name)?.baud ?? 921600,
    });
    const opened = store.sessions.find(s => s.port === targetPort && s.connected);
    if (selected.value && opened) {
      const paired = store.sessions.find(s => s.port === log?.name && s.connected);
      opened.project = markRaw(rememberProject(selected.value, opened.baud, name.value.trim(), paired ? log : undefined, paired?.baud));
    }
    connectionOpen.value = false;
    message.success(`已连接 ${targetPort}，正在识别型号`);
    if (store.lastError) message.warning(store.lastError);
    // Identification stays bound to this device even if the user switches views.
    void store.detectProfile(targetPort).then((model) => {
      if (model) message.success(`${targetPort} · ${model}`);
    });
  } catch (e) { error.value = `连接失败：${e}。请检查设备连接、驱动及端口占用后重试。`; }
  finally { busy.value = false; }
}
function setOpen(open: boolean) { if (!busy.value) connectionOpen.value = open; }
</script>

<template>
  <n-modal :show="connectionOpen" @update:show="setOpen" preset="card" title="连接设备"
    class="connection-dialog" style="width: min(520px, 92vw)" :closable="!busy" :mask-closable="!busy" :close-on-esc="!busy">
    <div class="connection-content">
    <p class="intro">按驱动描述推荐串口，连接前请核对设备。成功后在本机记住名称和串口参数。</p>
    <div class="field"><label id="connect-port-label">AT 串口</label><div class="port-row">
      <n-select v-model:value="port" aria-labelledby="connect-port-label" :options="availablePorts" placeholder="选择设备串口" filterable :disabled="busy || refreshing" />
      <n-button :loading="refreshing" :disabled="busy" @click="refresh()">刷新串口</n-button>
    </div></div>
    <p v-if="!refreshing && !availablePorts.length" class="hint">未发现串口。请连接 USB 设备并安装对应驱动，然后刷新。</p>
    <p v-else-if="!refreshing && availablePorts.every((p) => p.disabled)" class="hint">所有串口均已打开，可关闭此面板并在顶部切换设备。</p>
    <div v-else-if="!refreshing" class="port-hint">
      <span v-if="role === 'at'">已识别 AT 口 · {{ port }}</span>
      <span v-else-if="role === 'log' || !port" class="warning">疑似日志口，请核对 AT 串口</span>
      <span v-else>串口用途未知，请核对</span>
      <n-button v-if="remembered" size="tiny" quaternary :disabled="busy" @click="forget">忘记配置</n-button>
    </div>
    <div class="field"><label for="connect-baud">波特率</label>
      <input id="connect-baud" v-model.number="baud" type="number" min="1" max="4000000" step="1" list="common-baud" :disabled="busy" />
      <datalist id="common-baud"><option v-for="b in [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600]" :key="b" :value="b" /></datalist>

    </div>
    <div class="field"><label id="connect-name-label">设备名称（可选）</label>
      <n-input v-model:value="name" aria-labelledby="connect-name-label" placeholder="例如：1 号测试板" :disabled="busy" />
    </div>
    <p v-if="reconnectingGroup" class="hint">重新连接现有设备，保留已关联的日志串口。</p>
    <details v-else :open="advanced" @toggle="advanced = ($event.target as HTMLDetailsElement).open">
      <summary>高级连接：同时采集日志串口</summary>
      <div v-if="suggested.length" class="port-hint">疑似日志口
        <n-button v-for="p in suggested" :key="p.name" size="tiny" secondary :disabled="busy" @click="logPort = p.name">{{ p.name }}</n-button>
      </div>
      <div class="field"><label id="connect-log-label">日志串口（可选）</label>
        <n-select v-model:value="logPort" aria-labelledby="connect-log-label" :options="logOptions" clearable placeholder="选择日志串口" :disabled="busy" />
      </div>
      <div class="field"><label for="connect-log-baud">日志串口波特率</label><input id="connect-log-baud" v-model.number="logBaud" type="number" min="1" max="4000000" step="1" :disabled="busy" /></div>
    </details>
    <n-checkbox v-model:checked="store.recordLogs" :disabled="busy">为新连接自动保存日志到本机</n-checkbox>
    <p class="hint">日志可能含设备标识、指令和密钥。每次连接保留最近 8 卷，每卷约 8 MiB，在日志分析页可打开目录。重启软件后默认关闭。</p>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    </div>
    <template #footer><div class="actions"><n-button :disabled="busy" @click="setOpen(false)">取消</n-button><n-button type="primary" :disabled="!canConnect || refreshing" :loading="busy" @click="connect">连接并识别</n-button></div></template>
  </n-modal>
</template>

<style scoped>
.connection-content { max-height: 68vh; overflow: auto; padding: 2px 8px 2px 2px; }
.port-hint { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; color: var(--brand-primary); background: var(--brand-primary-soft); border-radius: 6px; padding: 6px 10px; font-size: 12px; }
.warning { color: var(--status-danger); }
.intro { margin: 0; color: var(--text-secondary); line-height: 1.6; }
.field { display: flex; flex-direction: column; gap: 7px; margin: 10px 0; }
.field label { font-weight: 500; }
.port-row, .actions { display: flex; gap: 10px; }
.port-row > .n-select { flex: 1; min-width: 0; }
.actions { justify-content: flex-end; }
input { padding: 8px 10px; border: 1px solid var(--border-default); border-radius: 6px; background: var(--surface-base); color: var(--text-primary); font: inherit; }
small, .hint { color: var(--text-secondary); font-size: 12px; }
summary { cursor: pointer; color: var(--text-secondary); padding: 8px 0; }
.error { color: var(--status-danger); line-height: 1.6; }
</style>
