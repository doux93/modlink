<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { NButton, NModal, useMessage } from "naive-ui";
import { useSerialStore } from "../../stores/serial";
import type { ExecutionTarget } from "../../types";
import { canCompare } from "../../utils/consoleFrames";

const props = defineProps<{ peer: string; text: string; enabled: boolean }>();
const store = useSerialStore();
const message = useMessage();
const pending = ref<{ targets: ExecutionTarget[]; command: string }>();
const busy = ref(false);
const command = computed(() => props.text.trim());
const allowed = computed(() => props.enabled && canCompare(command.value));
watch([() => store.activePort, () => props.peer, command, allowed], () => { pending.value = undefined; });
function prepare() {
  if (!allowed.value || busy.value) return;
  try {
    const targets = [store.activePort, props.peer].map(port => store.executionTarget(port));
    pending.value = { targets, command: command.value };
  } catch (error) { message.error(String(error)); }
}
async function confirm() {
  const request = pending.value;
  if (!request || busy.value || !allowed.value) return;
  pending.value = undefined;
  const { targets } = request;
  if (targets[0].port === targets[1].port || targets.some(t =>
    store.deviceGroups.some(g => g.logPort === t.port) ||
    !store.sessions.some(s => s.connected && !s.closing && s.port === t.port && s.generation === t.sessionGeneration))) {
    message.warning("设备连接已变化，请重新选择后确认");
    return;
  }
  busy.value = true;
  try {
    const results = await Promise.allSettled(targets.map(t => store.writeTo(t, request.command, false, true)));
    const report = results.map((r, i) => targets[i].port + (r.status === "fulfilled" ? " 成功" : " 失败 " + r.reason)).join(" · ");
    if (results.some(r => r.status === "rejected")) message.error(report);
    else message.success(report);
  } finally { busy.value = false; }
}
</script>

<template>
  <span title="支持 AT、ATI、AT+CSQ、AT+CESQ、厂商及型号查询、注册及网络状态查询。请使用文本并勾选回车换行。">
    <n-button block size="small" secondary :disabled="!allowed" :loading="busy" @click="prepare">同步查询</n-button>
  </span>
  <n-modal :show="!!pending" preset="dialog" title="确认同步查询" positive-text="同时发送" negative-text="取消"
    @positive-click="confirm" @update:show="pending = undefined">
    将向 {{ store.activePort }} 和 {{ peer }} 分别发送一次 <b>{{ pending?.command }}</b>。两台设备独立返回结果。
  </n-modal>
</template>
