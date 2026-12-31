<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Search, ArrowDownLeft, Copy, BookOpen } from "@lucide/vue";
import { useMessage } from "naive-ui";
import { commandGuide, searchGuide } from "../services/commandGuide";
import { useSerialStore } from "../stores/serial";
import { useWorkspace } from "../composables/useWorkspace";
import { useUiPrefs } from "../composables/useUiPrefs";
const props = defineProps<{ initial?:string; popup?:boolean }>();
const emit = defineEmits<{ close:[] }>();
const store = useSerialStore(), toast = useMessage();
const { commandRequest } = useWorkspace();
const { activeView } = useUiPrefs();
const query = ref(props.initial || "");
const all = computed(()=> commandGuide(store.knowledge,store.activeProfile));
const hits = computed(()=>searchGuide(all.value,query.value));
const page = ref(30), index = ref(0);
const current = computed(()=>hits.value[index.value]);
const list = ref<HTMLElement>();
watch(hits,()=>{page.value=30;index.value=0;if(list.value)list.value.scrollTop=0;});
function step(delta:number) {
  index.value=Math.max(0,Math.min(index.value+delta,page.value-1,hits.value.length-1));
  list.value?.querySelectorAll('button')[index.value]?.scrollIntoView({block:"nearest"});
}
function accept(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (!event.repeat) fill();
}
function fill() {
  const s = store.activeSession;
  if (!s?.connected || s.closing || !current.value) return;
  commandRequest.value={port:s.port,generation:s.generation,command:current.value.insert};
  emit("close");
  activeView.value="console";
}
async function copy() {
  try { await navigator.clipboard.writeText(current.value.insert); toast.success("已复制指令"); }
  catch { toast.error("无法写入剪贴板，请选中指令复制"); }
}
</script>
<template>
  <section class="library">
    <label class="finder"><Search :size="17"/>
      <input v-model="query" :autofocus="popup" placeholder="搜索 AT 指令或用途，如信号、注册、APN" aria-label="搜索 AT 指令或用途"
        @keydown.down="!$event.isComposing && ($event.preventDefault(),step(1))"
        @keydown.up="!$event.isComposing && ($event.preventDefault(),step(-1))"
        @keydown.enter="accept"/>
      <small>{{ hits.length }} 条</small>
    </label>
    <div v-if="current" class="results">
      <div ref="list" class="cmds">
        <button v-for="(row,i) in hits.slice(0,page)" :key="row.cmd" :aria-pressed="i===index" @click="index=i">
          <b>{{ row.cmd }}</b><small>{{ row.doc }}</small>
        </button>
        <button v-if="hits.length>page" @click="page+=30">显示更多</button>
      </div>
      <article>
        <small class="source"><BookOpen :size="14"/>{{ current.source }}</small>
        <h3>{{ current.cmd }}</h3><code>{{ current.syntax }}</code>
        <p>{{ current.doc }}</p>
        <p v-if="current.risk!=='none'" class="risk">请核对操作影响 · {{ current.risk }}</p>
        <template v-if="current.example && current.example!==current.syntax"><small>示例</small><code>{{ current.example }}</code></template>
        <footer>
          <button class="copy" @click="copy"><Copy :size="14"/>复制</button>
          <button v-if="store.activeSession?.connected" class="fill" :disabled="store.activeSession.closing" @click="fill"><ArrowDownLeft :size="15"/>填入 {{ store.activePort }}</button>
        </footer>
        <small>仅填入指令，发送前请确认参数与型号。</small>
      </article>
    </div>
    <p v-else class="empty">没有匹配的指令。试试更短的关键词，或核对设备型号。</p>
  </section>
</template>
<style scoped>
.library { display:grid; gap:12px; min-width:0; font-size:13px; }
.finder,.source,footer,footer button { display:flex; gap:8px; align-items:center; }
.finder { background:var(--surface-base); border:1px solid var(--border-default); border-radius:9px; padding:9px 12px; color:var(--text-secondary); }
.finder:focus-within { border-color:var(--brand-primary); }
input,button { font:inherit; color:var(--text-primary); background:transparent; border:0; }
input { flex:1; min-width:0; outline:none; }
.results { display:grid; grid-template-columns:35% 1fr; height:clamp(225px,39vh,375px); }
.cmds, article { overflow:auto; min-width:0; }
button { border-radius:7px; padding:8px 11px; cursor:pointer; }
.cmds { padding-right:9px; border-right:1px solid var(--border-subtle); }
.cmds button { width:100%; text-align:left; }
button:hover,.copy { background:var(--surface-hover); }
button[aria-pressed=true] { background:var(--brand-primary-soft); color:var(--brand-primary); }
small { display:block; color:var(--text-secondary); font-size:12px; }
.cmds b,.cmds small { display:block; white-space:nowrap; text-overflow:ellipsis; overflow:hidden; }
.cmds b { font:600 14px Consolas,monospace; margin-bottom:3px; }
article { padding:4px 8px 4px 20px; overflow-wrap:anywhere; }
h3 { font-size:20px; margin:8px 0; }
code { display:block; background:var(--surface-base); padding:8px; border-radius:6px; white-space:pre-wrap; user-select:text; }
p { line-height:1.7; margin:10px 0; user-select:text; }
footer { margin:16px 0 8px; flex-wrap:wrap; }
.source { display:flex; color:var(--brand-primary); }
.fill { background:#2460d3; color:white; }
.fill:hover { background:#174cb3; }
.risk { color:var(--status-danger); }
</style>
