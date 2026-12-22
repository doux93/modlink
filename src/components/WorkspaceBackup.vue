<script setup lang="ts">
import { computed, ref, shallowRef } from "vue";
import { NButton, NModal, useMessage } from "naive-ui";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { useSerialStore } from "../stores/serial";
import { applyBackup, decodeBackup, encodeBackup, MAX_BACKUP } from "../services/workspaceBackup";
import { useAsyncAction } from "../composables/useAsyncAction";
import { version } from "../../package.json";

const emit = defineEmits<{ close: [] }>();
const store = useSerialStore();
const message = useMessage();
const fileInput = ref<HTMLInputElement>();
const preview = shallowRef<ReturnType<typeof decodeBackup>>();
const { run, error, busy } = useAsyncAction("操作未完成");
const blocked = computed(() => !store.quickLoaded || !store.quickGuardReady || store.quickClosing || store.quickLoading);
const count = (file: typeof store.quickCmds) => file?.groups.reduce((sum, g) => sum + g.items.length, 0) ?? 0;
function exportFile() {
  return run(async () => {
    const content = encodeBackup(store.quickCmds);
    const path = await save({ defaultPath: `ModuLink-${version}-${Date.now()}.mlbackup`,
      filters: [{ name: "ModuLink 工作区", extensions: ["mlbackup"] }] });
    if (!path) return;
    await invoke("save_text_file", { path, content });
    message.success("已保存工作区备份");
  });
}
async function choose(event: Event) {
  const el = event.target as HTMLInputElement;
  const file = el.files?.[0];
  el.value = "";
  if (!file) return;
  preview.value = undefined;
  await run(async () => {
    if (file.size > MAX_BACKUP) throw new Error("备份超过 5 MiB 上限");
    preview.value = decodeBackup(await file.text());
  });
}
async function restore() {
  const data = preview.value;
  if (!data || blocked.value) return;
  await run(async () => {
    await store.flushQuickCmds();
    if (blocked.value || store.quickDirty) throw new Error("当前配置仍在变化，请稍后重试");
    await applyBackup(data, async commands => {
      await invoke("save_quickcmds", { data: commands });
      store.quickCmds = commands;
    });
    message.success("工作区已恢复，未向设备发送任何指令");
    emit("close");
  });
}
</script>

<template>
  <n-modal show preset="card" title="工作区备份与恢复" style="width: min(520px,92vw)"
    :closable="!busy" :mask-closable="!busy" :close-on-esc="!busy" @update:show="!busy && emit('close')">
    <div class="backup-content">
      <div class="inventory">
        <span>当前工作区 · v{{ version }}</span>
        <b>{{ store.quickCmds?.groups.length ?? 0 }} 组 · {{ count(store.quickCmds) }} 条指令</b>
      </div>
      <p>备份快捷指令、收藏、循环参数、主题、终端字号和侧栏偏好。不包含 AI 配置、串口记录、数据库或自定义诊断流程。</p>
      <p>文件为明文，指令和备注可能含有敏感信息。请妥善保存，只恢复可信文件。</p>
      <div class="actions">
        <n-button :disabled="busy || blocked" secondary type="primary" @click="exportFile">导出当前备份</n-button>
        <n-button :disabled="busy || blocked" @click="fileInput?.click()">选择备份文件</n-button>
        <input ref="fileInput" type="file" hidden accept=".mlbackup" @change="choose" />
      </div>
      <div v-if="preview" class="preview-backup">
        <b>待恢复 · {{ preview.created }}</b>
        <p>{{ preview.ui.theme === "dark" ? "深色" : "浅色" }}主题 · 终端 {{ preview.ui.fontSize }} px</p>
        <p v-if="preview.file">将替换当前快捷指令，恢复 {{ preview.file.groups.length }} 组、{{ count(preview.file) }} 条指令。建议先导出当前备份。</p>
        <p v-else>仅恢复界面偏好，保留现有指令。</p>
      </div>
      <p v-if="blocked" role="alert">请先完成快捷指令的加载或修复。</p>
      <p v-if="error" role="alert">{{ error }}</p>
    </div>
    <template #footer>
      <div class="actions footer">
        <n-button :disabled="busy" @click="emit('close')">取消</n-button>
        <n-button v-if="preview" type="primary" :disabled="blocked" :loading="busy" @click="restore">确认恢复</n-button>
      </div>
    </template>
  </n-modal>
</template>

<style scoped>
.backup-content { display:grid; gap:14px; max-height:63vh; overflow:auto; }
.inventory, .actions { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.inventory { justify-content:space-between; padding:14px; background:var(--brand-primary-soft); color:var(--brand-primary); border-radius:8px; }
p { font-size:13px; color:var(--text-secondary); line-height:1.65; overflow-wrap:anywhere; margin:0; }
.preview-backup { background:var(--surface-base); padding:12px; border-radius:8px; display:grid; gap:5px; }
.footer { justify-content:flex-end; }
[role=alert] { color:var(--status-danger); }
</style>
