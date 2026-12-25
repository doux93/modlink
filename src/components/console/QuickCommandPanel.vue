<script setup lang="ts">
import {
  NButton,
  NCheckbox,
  NDropdown,
  NInput,
  NInputNumber,
  NModal,
  NPopconfirm,
  NTab,
  NTabs,
  NTag,
  useMessage,
} from "naive-ui";
import { computed, onUnmounted, ref, watch } from "vue";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { Pencil, Trash2, Star, GripVertical } from "@lucide/vue";
import AppIcon from "../AppIcon.vue";
import { useSerialStore } from "../../stores/serial";
import { useExecutionStore } from "../../stores/execution";
import { useQuickCommandRunner } from "../../composables/useQuickCommandRunner";
import { useAsyncAction } from "../../composables/useAsyncAction";
import { fillCommands, templateFields } from "../../utils/commandTemplates";
import type { QuickCommand, QuickCmdsFile, ExecutionTarget } from "../../types";

defineProps<{ floating?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const store = useSerialStore();
const message = useMessage();
const editBlocked = computed(() => !store.quickLoaded || store.quickLoading || !store.quickGuardReady || store.quickClosing);
const connected = computed(() => store.activeSession?.connected ?? false);

// ---------------- 快捷指令 ----------------
const activeGroup = ref(0);
const executions = useExecutionStore();
const quickRunner = useQuickCommandRunner({
  execute: (target, steps, id) => store.executeAtSequence(target, steps, "quick_command", "stop_on_error", undefined, id),
  write: (target, command) => store.writeTo(target, command.text, command.format === "hex", command.append_newline, "quick_command"),
  stop: async (id) => {
    try { return await executions.stop(id); }
    catch (error) { message.error(`停止任务失败：${error}`); }
  },
});
const { looping, runningTarget } = quickRunner;
watch(() => executions.records.filter((record) => record.status === "running").map((record) => record.executionId),
  (ids) => ids.forEach(quickRunner.onExecutionStarted));
onUnmounted(() => { void quickRunner.stop(); });

// ---- 编辑（增删改 + 分组管理，全部自动持久化） ----
const showEdit = ref(false);
const editIdx = ref(-1); // -1 = 新增
const editDraft = ref<QuickCommand>(blankCmd());

function blankCmd(): QuickCommand {
  return { text: "", format: "text", append_newline: true, selected: false, note: "" };
}

function ensureQuickCmds() {
  if (!store.quickCmds?.groups.length) {
    store.quickCmds = {
      schema: "modulink/quickcmds@1",
      name: "我的指令集",
      groups: [{ name: "默认分组", items: [] }],
      loop: { times: 1, interval_ms: 300 },
      warnings: [],
    };
  }
}

function openEdit(idx: number) {
  if (editBlocked.value) return;
  ensureQuickCmds();
  editIdx.value = idx;
  editDraft.value =
    idx >= 0
      ? { ...store.quickCmds!.groups[activeGroup.value].items[idx] }
      : blankCmd();
  showEdit.value = true;
}

function saveEdit() {
  if (editBlocked.value) return;
  if (!editDraft.value.text.trim()) {
    message.warning("指令内容不能为空");
    return;
  }
  try { templateFields([editDraft.value]); }
  catch (error) { message.warning(String(error)); return; }
  const items = store.quickCmds!.groups[activeGroup.value].items;
  if (editIdx.value >= 0) {
    items[editIdx.value] = { ...editDraft.value };
  } else {
    items.push({ ...editDraft.value });
  }
  if (editIdx.value < 0) { query.value = ""; favorites.value = false; }
  showEdit.value = false;
  store.persistQuickCmds();
}

function removeCmd(idx: number) {
  if (editBlocked.value) return;
  store.quickCmds!.groups[activeGroup.value].items.splice(idx, 1);
  store.persistQuickCmds();
}

const favorites = ref(false);
const query = ref("");
const visible = computed(() => {
  const search = query.value.trim().toLowerCase();
  return (store.quickCmds?.groups[activeGroup.value]?.items ?? [])
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => (!favorites.value || c.favorite) && (!search || (c.note + " " + c.text).toLowerCase().includes(search)));
});
const selected = computed(() => visible.value.filter(({ c }) => c.selected).map(({ c }) => c));
function star(c: QuickCommand) {
  if (editBlocked.value) return;
  c.favorite = !c.favorite;
  store.persistQuickCmds();
}

// Pointer capture also works when WebView2 owns native file drag events.
const drag = ref<{ from: number; to: number }>();
watch([activeGroup, query, favorites], () => { drag.value = undefined; });
function beginDrag(event: PointerEvent, i: number) {
  if (event.button !== 0 || editBlocked.value) return;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  drag.value = { from: i, to: i };
}
function pointerMove(event: PointerEvent) {
  if (!drag.value) return;
  const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-command-index]");
  drag.value.to = row ? Number(row.dataset.commandIndex) : -1;
}
function keyboardMove(i: number, delta: number, event: KeyboardEvent) {
  const next = visible.value[visible.value.findIndex(row => row.i === i) + delta];
  if (!next) return;
  const target = (event.target as HTMLElement).closest(".quick-list");
  moveCmd(i, next.i - i);
  target?.querySelector<HTMLButtonElement>(`[data-command-index="${next.i}"] .grip`)?.focus();
}
function endDrag() {
  const value = drag.value;
  drag.value = undefined;
  if (value && value.to >= 0 && value.to !== value.from) moveCmd(value.from, value.to - value.from);
}

function moveCmd(idx: number, delta: number) {
  if (editBlocked.value) return;
  const items = store.quickCmds!.groups[activeGroup.value].items;
  const to = idx + delta;
  if (to < 0 || to >= items.length || idx < 0 || idx >= items.length) return;
  items.splice(to, 0, ...items.splice(idx, 1));
  store.persistQuickCmds();
}

// ---- 分组管理 ----
const showGroupEdit = ref(false);
const showRemoveGroup = ref(false);
const groupNameDraft = ref("");

function addGroup() {
  if (editBlocked.value) return;
  ensureQuickCmds();
  store.quickCmds!.groups.push({ name: `分组 ${store.quickCmds!.groups.length + 1}`, items: [] });
  activeGroup.value = store.quickCmds!.groups.length - 1;
  store.persistQuickCmds();
}

function openGroupRename() {
  if (editBlocked.value) return;
  groupNameDraft.value = store.quickCmds!.groups[activeGroup.value].name;
  showGroupEdit.value = true;
}

function saveGroupRename() {
  if (editBlocked.value) return;
  if (groupNameDraft.value.trim()) {
    store.quickCmds!.groups[activeGroup.value].name = groupNameDraft.value.trim();
    store.persistQuickCmds();
  }
  showGroupEdit.value = false;
}

watch(() => store.quickCmds, () => {
  activeGroup.value = 0;
  favorites.value = false;
  query.value = "";
  showEdit.value = showRemoveGroup.value = showGroupEdit.value = false;
  dismiss();
}, { flush: "sync" });
function removeGroup() {
  if (editBlocked.value) return;
  store.quickCmds!.groups.splice(activeGroup.value, 1);
  if (!store.quickCmds!.groups.length) {
    store.quickCmds!.groups.push({ name: "默认分组", items: [] });
  }
  activeGroup.value = Math.max(0, activeGroup.value - 1);
  store.persistQuickCmds();
}

const { busy: transferring, error: transferError, run: transfer } = useAsyncAction("配置文件操作失败", (error) => message.error(error));
const incoming = ref<{ file: QuickCmdsFile; revision: number }>();
const countCommands = (file: QuickCmdsFile) => file.groups.reduce((n, group) => n + group.items.length, 0);
// Cleared or fractional inputs must not put null/floats into Rust u32 fields.
const parseWhole = (value: string) => /^\d+$/.test(value.trim()) ? Number(value) : NaN;
function importIni() {
  return transfer(async () => {
    const revision = store.quickRevision;
    const path = await openDialog({ filters: [{ name: "老工具配置", extensions: ["ini"] }] });
    if (!path || typeof path !== "string") return;
    const file = await invoke<QuickCmdsFile>("import_legacy", { path });
    if (!countCommands(file)) throw new Error("未找到有效指令，已保留当前配置");
    incoming.value = { file, revision };
  });
}
async function confirmImport() {
  const preview = incoming.value;
  if (!preview || editBlocked.value || transferring.value) return;
  await transfer(async () => {
    await store.replaceQuickCmds(preview.file, preview.revision);
    incoming.value = undefined;
    message.success(`已导入 ${preview.file.groups.length} 组，共 ${countCommands(preview.file)} 条指令`);
  });
}
function exportIni() {
  return transfer(async () => {
    if (!store.quickCmds) return;
    const data: QuickCmdsFile = JSON.parse(JSON.stringify(store.quickCmds));
    if (data.groups.some(g => g.items.length > 25))
      throw new Error("老版 INI 每组最多 25 条，请拆分分组或在高级工具中导出工作区备份");
    const path = await saveDialog({ defaultPath: `${data.name}_导出.ini`, filters: [{ name: "老工具配置", extensions: ["ini"] }] });
    if (!path) return;
    await store.exportLegacy(path, data);
    message.success("已导出 INI。备注、收藏和模板功能请用工作区备份保留");
  });
}

interface Plan {
  target: ExecutionTarget;
  items: QuickCommand[];
  times: number;
  interval: number;
  batch: boolean;
  fields: string[];
}
const plan = ref<Plan>();
const values = ref(new Map<string, string>());
const sending = ref(false);
const preview = computed(() => {
  try { return { items: fillCommands(plan.value?.items ?? [], values.value), error: "" }; }
  catch (error) { return { items: [], error: String(error) }; }
});
function dismiss() {
  plan.value = undefined;
  values.value.clear();
}
watch(() => [store.activePort, store.activeSession?.generation, connected.value], dismiss);
function prepare(commands: QuickCommand[], batch: boolean) {
  if (sending.value || looping.value || !commands.length || !store.quickCmds || !connected.value) return;
  try {
    const { times, interval_ms } = store.quickCmds.loop;
    if (batch && (!Number.isSafeInteger(times) || times < 1 || !Number.isSafeInteger(interval_ms) || interval_ms < 0))
      throw new Error("请检查循环次数和间隔");
    const fields = templateFields(commands);
    const request = { target: store.executionTarget(store.activePort), fields, batch,
      items: commands.map(c => ({ ...c })), times: batch ? times : 1, interval: interval_ms };
    if (fields.length || batch) plan.value = request;
    else void execute(request, request.items);
  } catch (error) { message.warning(String(error)); }
}
async function execute(request: Plan, items: QuickCommand[]) {
  if (sending.value || looping.value || !items.length) return;
  const { target, batch, times, interval } = request;
  dismiss();
  sending.value = true;
  try {
    if (target.port !== store.activePort || target.sessionGeneration !== store.executionTarget(target.port).sessionGeneration)
      throw new Error("连接已变化，请重新选择");
    if (batch) {
      await executions.init();
      await quickRunner.run(target, items, times, interval);
    } else {
      const [c] = items;
      await store.writeTo(target, c.text, c.format === "hex", c.append_newline, "quick_command");
    }
  } catch (error) { message.error(`发送已停止：${error}`); }
  finally { sending.value = false; }
}
</script>

<template>
  <aside class="quick" :class="{ 'quick-floating': floating }" aria-label="快捷指令" @keydown.esc.stop="emit('close')">
    <div class="quick-head">
      <b>快捷指令</b>
      <div>
        <n-button size="tiny" quaternary :disabled="transferring || editBlocked" @click="importIni">导入老 ini</n-button>
        <n-button size="tiny" quaternary :disabled="!store.quickCmds || transferring" @click="exportIni">
          导出
        </n-button>
        <n-button v-if="floating" size="tiny" quaternary aria-label="关闭快捷指令面板" @click="emit('close')">关闭</n-button>
      </div>
    </div>
    <p v-if="floating" class="floating-hint">临时展开，关闭后继续查看完整终端。</p>
    <p v-if="transferError" class="transfer-error" role="alert">{{ transferError }}；可重新操作。</p>
    <p class="save-state" role="status">{{ store.quickLoading ? "正在读取快捷指令…" : store.quickSaving ? "正在保存…" : store.quickDirty ? "有未保存的修改" : store.quickLoaded ? "已保存到本机" : "快捷指令尚未读取" }}</p>
    <fieldset :disabled="editBlocked" class="quick-editor">
    <template v-if="store.quickCmds">
      <div class="group-bar">
        <n-tabs v-model:value="activeGroup" type="line" size="small" class="tabs-flex">
          <n-tab v-for="(g, i) in store.quickCmds.groups" :key="i" :name="i">
            {{ g.name }}
          </n-tab>
        </n-tabs>
        <n-dropdown :disabled="editBlocked"
          trigger="click"
          :options="[
            { label: '新建分组', key: 'add' },
            { label: '重命名当前分组', key: 'rename' },
            { label: '删除当前分组', key: 'remove' },
          ]"
          @select="(k: string) => (k === 'add' ? addGroup() : k === 'rename' ? openGroupRename() : (showRemoveGroup = true))"
        >
          <n-button size="tiny" quaternary>⋯</n-button>
        </n-dropdown>
      </div>
      <div class="quick-filter">
        <n-input v-model:value="query" size="small" placeholder="搜索指令或备注" clearable />
        <n-button size="small" :type="favorites ? 'primary' : 'default'" :aria-pressed="favorites" secondary @click="favorites = !favorites">收藏</n-button>
      </div>
      <div class="quick-list">
        <p v-if="!visible.length" class="save-state">{{ favorites ? '本组暂无匹配的收藏' : '暂无匹配指令' }}</p>
        <div
          v-for="{ c, i } in visible"
          :key="i"
          class="quick-item" :class="{ destination: drag?.to === i }" :data-command-index="i"
        >
          <button type="button" class="grip" title="拖动排序，或按上下键移动" aria-label="调整指令顺序"
            @pointerdown="beginDrag($event, i)" @pointermove="pointerMove" @pointerup="endDrag" @lostpointercapture="drag = undefined"
            @keydown.up.prevent="keyboardMove(i, -1, $event)" @keydown.down.prevent="keyboardMove(i, 1, $event)">
            <AppIcon :icon="GripVertical" :size="14" />
          </button>
          <n-checkbox v-model:checked="c.selected" :disabled="editBlocked" size="small" @update:checked="store.persistQuickCmds()" />
          <button type="button" class="star" :class="{ starred: c.favorite }" :aria-pressed="!!c.favorite"
            :title="c.favorite ? '取消收藏' : '收藏指令'" :aria-label="c.favorite ? '取消收藏' : '收藏指令'" @click="star(c)">
            <AppIcon :icon="Star" :size="14" />
          </button>
          <span class="quick-text" :title="c.note ? `${c.note}\n${c.text}` : c.text" @dblclick="openEdit(i)">
            <n-tag v-if="c.format === 'hex'" size="tiny" type="warning" :bordered="false">
              HEX
            </n-tag>
            {{ c.note || c.text }}
          </span>
          <span class="item-ops">
            <n-button size="tiny" quaternary aria-label="编辑指令" @click="openEdit(i)">
              <AppIcon :icon="Pencil" :size="13" />
            </n-button>
            <n-popconfirm @positive-click="removeCmd(i)">
              <template #trigger>
                <n-button size="tiny" quaternary aria-label="删除指令">
                  <AppIcon :icon="Trash2" :size="13" />
                </n-button>
              </template>
              删除这条指令？
            </n-popconfirm>
          </span>
          <n-button size="tiny" secondary type="primary" :disabled="!connected || sending || looping" @click="prepare([c], false)">发送</n-button>
        </div>
        <n-button size="tiny" dashed block class="mt-6" @click="openEdit(-1)">
          ＋ 新增指令
        </n-button>
      </div>
      <div class="quick-foot">
        <span class="loop-cfg">
          循环
          <n-input-number
            :parse="parseWhole" :max="4294967295" v-model:value="store.quickCmds.loop.times" :disabled="editBlocked"
            size="tiny"
            :min="1"
            style="width: 56px" :show-button="false"
            @update:value="store.persistQuickCmds()"
          />
          次 · 间隔
          <n-input-number
            :parse="parseWhole" :max="4294967295" v-model:value="store.quickCmds.loop.interval_ms" :disabled="editBlocked"
            size="tiny"
            :min="0"
            :step="100"
            style="width: 65px" :show-button="false"
            @update:value="store.persistQuickCmds()"
          />
          ms
        </span>
        <span v-if="runningTarget" class="kb-hint">执行目标：{{ runningTarget.port }}</span>
        <n-button v-if="!looping" size="tiny" type="primary" :disabled="!connected || !selected.length || sending" @click="prepare(selected, true)">
          发送选中 ({{ selected.length }})
        </n-button>
        <n-button v-else size="tiny" type="error" @click="quickRunner.stop()">停止</n-button>
      </div>
    </template>
    <div v-else class="quick-empty">
      <p>{{ store.quickLoaded ? '还没有快捷指令' : '读取完成后可编辑快捷指令' }}</p>
      <n-button size="small" type="primary" ghost :loading="transferring" @click="importIni">
        导入 ini 配置
      </n-button>
      <n-button size="small" quaternary @click="openEdit(-1)">或手动新建一条</n-button>
      <small>支持旧版 UART 配置，也可手动添加常用指令。</small>
    </div>

</fieldset>
<n-modal :show="!!incoming" preset="card" title="导入旧版指令" style="width: min(460px, 92vw)"
  :closable="!transferring" :mask-closable="!transferring" :close-on-esc="!transferring"
  @update:show="!transferring && (incoming = undefined)">
  <div v-if="incoming" class="edit-form">
    <strong>{{ incoming.file.name }} · {{ incoming.file.groups.length }} 组 · {{ countCommands(incoming.file) }} 条指令</strong>
    <span>确认后将替换当前的 {{ store.quickCmds ? countCommands(store.quickCmds) : 0 }} 条指令及循环设置。不会向设备发送指令。</span>
    <span v-for="(warning, i) in incoming.file.warnings.slice(0, 3)" :key="i">{{ warning }}</span>
    <span v-if="incoming.file.warnings.length > 3">共 {{ incoming.file.warnings.length }} 条提示，仅显示前 3 条。</span>
    <span v-if="transferError" class="transfer-error" role="alert">{{ transferError }}</span>
  </div>
  <template #footer>
    <div class="modal-actions">
      <n-button :disabled="transferring" @click="incoming = undefined">取消</n-button>
      <n-button type="primary" :loading="transferring" :disabled="editBlocked" @click="confirmImport">确认导入</n-button>
    </div>
  </template>
</n-modal>
<n-modal :show="!!plan" preset="card" style="width: min(480px, 92vw)" title="确认指令" @update:show="dismiss">
  <div v-if="plan" class="edit-form preview">
    <b>{{ plan.target.port }} · {{ plan.items.length }} 条 × {{ plan.times }} 次</b>
    <label v-for="field in plan.fields" :key="field">{{ field }}
      <n-input :value="values.get(field) ?? ''" :placeholder="'填写' + field" @update:value="values.set(field, $event)" />
    </label>
    <span v-if="preview.error">{{ preview.error }}</span>
    <code v-for="(c, i) in preview.items" :key="i">{{ i + 1 }} · {{ c.text }}</code>
  </div>
  <template #footer>
    <div class="modal-actions">
      <n-button @click="dismiss">取消</n-button>
      <n-button type="primary" :disabled="!!preview.error || !plan" @click="plan && execute(plan, preview.items)">确认发送</n-button>
    </div>
  </template>
</n-modal>
<!-- 指令编辑弹窗 -->
<n-modal v-model:show="showEdit" preset="card" style="width: 520px"
  :title="editIdx >= 0 ? '编辑指令' : '新增指令'">
  <div class="edit-form">
    <n-input
      v-model:value="editDraft.text"
      type="textarea"
      :rows="3"
      :placeholder="editDraft.format === 'hex' ? 'Hex 数据，如 1A 2B 3C' : 'AT 指令或数据'"
    />
    <small v-pre>文本模板可写 AT+CGDCONT={{编号}}。发送前填写参数，相同名称只填一次。</small>
    <n-input v-model:value="editDraft.note" placeholder="备注（可选，显示为按钮名称）" />
    <div class="edit-row">
      <n-checkbox :checked="editDraft.format === 'hex'"
        @update:checked="(v: boolean) => (editDraft.format = v ? 'hex' : 'text')">
        Hex 发送
      </n-checkbox>
      <n-checkbox v-model:checked="editDraft.append_newline">追加回车换行</n-checkbox>
      <span class="edit-delay">
        延时
        <n-input-number v-model:value="editDraft.delay_ms" size="small" :precision="0" :max="60000" :min="0" :step="100"
          style="width: 110px" placeholder="默认" clearable />
        ms
      </span>
    </div>
  </div>
  <template #footer>
    <div class="modal-actions">
      <n-button @click="showEdit = false">取消</n-button>
      <n-button type="primary" @click="saveEdit">保存</n-button>
    </div>
  </template>
</n-modal>

<n-modal v-model:show="showRemoveGroup" preset="dialog" title="确认删除分组"
  positive-text="删除分组" negative-text="取消" @positive-click="removeGroup">
  删除「{{ store.quickCmds?.groups[activeGroup]?.name }}」和其中的 {{ store.quickCmds?.groups[activeGroup]?.items.length }} 条指令？删除后将自动保存。
</n-modal>
<!-- 分组重命名弹窗 -->
<n-modal v-model:show="showGroupEdit" preset="card" style="width: 380px" title="重命名分组">
  <n-input v-model:value="groupNameDraft" @keydown.enter="!$event.isComposing && $event.keyCode !== 229 && saveGroupRename()" />
  <template #footer>
    <div class="modal-actions">
      <n-button @click="showGroupEdit = false">取消</n-button>
      <n-button type="primary" @click="saveGroupRename">保存</n-button>
    </div>
  </template>
</n-modal>
  </aside>
</template>

<style scoped>
.quick-filter { display: flex; align-items: center; gap: 6px; margin-top: 8px; }
.quick-filter :deep(.n-input) { flex: 1; min-width: 0; }
.star, .grip { display: inline-flex; background: none; color: var(--text-secondary); padding: 2px; border: 0; cursor: pointer; }
.grip { cursor: grab; touch-action: none; color: var(--text-tertiary); }
.starred { color: var(--brand-primary); }
.starred :deep(svg) { fill: currentColor; }
.destination { box-shadow: inset 0 -2px var(--brand-primary); }
.preview { max-height: 56vh; overflow: auto; }
.preview code { white-space: pre-wrap; overflow-wrap: anywhere; padding: 8px; background: var(--surface-base); border-radius: 6px; }
.quick-editor { display: flex; flex-direction: column; flex: 1; min-height: 0; min-width: 0; margin: 0; padding: 0; border: 0; }
.save-state { margin: 0; padding: 2px; font-size: 12px; color: var(--text-tertiary); }
.quick {
  min-width: 200px; flex-shrink: 0;
  display: flex; flex-direction: column; padding: 10px 10px 10px 4px;
}
.quick-floating { position: absolute; right: 8px; top: 4px; bottom: 8px; z-index: 10; padding: 12px; background: var(--surface-raised); border: 1px solid var(--border-default); border-radius: 10px; box-shadow: var(--shadow-lg); }
.floating-hint { margin: 0 0 8px; font-size: 12px; line-height: 1.5; color: var(--text-secondary); }
.quick:not(.quick-floating) { background: var(--surface-raised); padding: 10px; margin: 10px 0; border: 1px solid var(--border-subtle); border-radius: 10px; }
.quick-head {
  display: flex; flex-wrap: wrap; gap: 4px; justify-content: space-between; align-items: center;
  padding: 2px; color: var(--text-primary);
}
.quick-list { flex: 1; min-height: 48px; overflow-y: auto; margin-top: 6px; }
.group-bar { display: flex; align-items: center; gap: 4px; }
.quick-item {
  display: flex; align-items: center; gap: 4px;
  padding: 6px 2px; border-radius: 6px;
  color: var(--text-primary);
}
.quick-item:hover { background: var(--surface-hover); }
.item-ops { display: none; flex-shrink: 0; }
.quick-item:hover .item-ops, .quick-item:focus-within .item-ops { display: inline-flex; }
.edit-form { display: flex; flex-direction: column; gap: 12px; }
.edit-row { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
.edit-delay { display: flex; align-items: center; gap: 6px; font-size: 13px; }
.quick-text {
  flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-family: Consolas, monospace; font-size: 12.5px;
  color: var(--text-primary);
}
.quick-foot {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding-top: 8px;
  border-top: 1px solid var(--border-subtle);
}
.loop-cfg {
  display: flex; flex: 1 1 250px; flex-wrap: wrap; align-items: center; gap: 4px;
  font-size: 12px; color: var(--text-secondary);
}
.quick-empty {
  flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 12px; color: var(--text-secondary); text-align: center; padding: 0 16px;
}
.transfer-error { color: var(--status-danger); font-size: 12px; overflow-wrap: anywhere; }
.quick-empty small { color: var(--text-tertiary); line-height: 1.5; }

.tabs-flex { flex: 1; min-width: 0; }
.mt-6 { margin-top: 6px; }
.modal-actions { display: flex; justify-content: flex-end; gap: 8px; }
.kb-hint { color: var(--text-secondary); }
</style>
