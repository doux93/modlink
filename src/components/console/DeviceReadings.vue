<script setup lang="ts">
import { computed, ref, watch, onUnmounted, onDeactivated } from "vue";
import { NModal } from "naive-ui";
import { Activity, ChevronDown, ArrowDownLeft } from "@lucide/vue";
import { probes } from "../../services/modemReadings";
import { useSerialStore } from "../../stores/serial";
import { useExecutionStore } from "../../stores/execution";
import { useUiPrefs } from "../../composables/useUiPrefs";
const store=useSerialStore(), executions=useExecutionStore();
const {activeView}=useUiPrefs();
const emit=defineEmits<{fill:[cmd:string]}>();
const show=ref(false), now=ref(Date.now());
let timer:ReturnType<typeof setInterval>|undefined;
const readings=computed(()=>store.activeSession?.readings);
const recentError=computed(()=>readings.value?.error);
const reason=computed(()=>store.activeErrorCodes[recentError.value?.value.toLowerCase().replace(" ",":") ?? ""]);
const rows=computed(()=>probes.map(p=>{
  const data=readings.value?.[p.key];
  return {...p,data,old:data && now.value-data.ts>120000};
}));
const stamp=(ts:number)=>new Date(ts).toLocaleTimeString("zh-CN",{hour12:false});
watch(()=>store.activeSession,()=>{show.value=false;});
watch(()=>store.activeSession?.connected, online=>{
  clearInterval(timer);
  if(online) {now.value=Date.now();timer=setInterval(()=>now.value=Date.now(),15000);}
  else show.value=false;
},{immediate:true});
onUnmounted(()=>clearInterval(timer));
onDeactivated(()=>show.value=false);
function ask() {
  if(!store.activeSession?.connected) return;
  const items=rows.value.filter(r=>r.data).map(r=>r.label+" "+r.data!.value+"（"+stamp(r.data!.ts)+"）");
  if(recentError.value)items.push("最近错误 "+recentError.value.value+"（"+stamp(recentError.value.ts)+"）");
  executions.pendingAiPrompt="请解释 "+store.activePort+" 以下历史读数，区分已知事实和待验证原因，给出只读检查建议。\n"+items.join("\n");
  show.value=false;
  activeView.value="ai";
}
</script>
<template>
  <button class="readings" aria-label="设备状态" title="查看本次连接的最近读数" @click="show=true">
    <Activity :size="15"/><b>设备状态</b>
    <span v-for="r in rows.slice(0,3)" :key="r.key" :class="{warn:r.data?.warn&&!r.old}" :title="r.data ? r.data.source+' · '+stamp(r.data.ts) : '暂无读数'">{{r.label}} {{r.old?'已过期':r.data?.value || '—'}}</span>
    <ChevronDown :size="13"/>
  </button>
  <n-modal v-model:show="show" preset="card" :title="'设备状态 · '+store.activePort" style="width:min(540px,92vw)">
    <div class="read-body">
      <p>来自本次连接的接收记录，超过两分钟标为过期。点击查询指令只填入控制台。</p>
      <div v-for="r in rows" :key="r.key" class="reading">
        <span>{{ r.label }}</span><div><b>{{r.data?.value || '暂无读数'}}</b>
        <small v-if="r.data">{{r.data.source}} · {{stamp(r.data.ts)}}{{r.old?' · 已过期':''}}</small></div>
        <button @click="show=false;emit('fill',r.cmd)">{{r.cmd}}<ArrowDownLeft :size="14"/></button>
      </div>
      <aside v-if="recentError"><b>最近错误 · {{recentError.value}} · {{ stamp(recentError.ts) }}</b>
        <p>{{reason?.meaning || '可结合设备诊断与型号手册进一步核对。'}}</p>
        <p v-if="reason?.suggestions.length">{{reason.suggestions[0]}}</p></aside>
      <footer><button :disabled="!recentError && !rows.some(r=>r.data)" @click="ask">生成 AI 分析草稿</button>
        <button @click="show=false;activeView='diag'">进入设备诊断</button></footer>
    </div>
  </n-modal>
</template>
<style scoped>
button,footer,.reading { display:flex;align-items:center;gap:8px; }
button { cursor:pointer; border:0; background:var(--brand-primary-soft); color:var(--brand-primary); font:inherit; font-size:13px; padding:7px 10px; border-radius:7px; }
button:disabled { opacity:.55; cursor:default; }
.readings { font-size:12px; padding:5px 8px; white-space:nowrap; }
.readings span { padding-left:8px; border-left:1px solid var(--border-default); color:var(--text-secondary); }
.readings .warn { color:var(--status-danger); }
.read-body { font-size:13px; max-height:65vh; overflow:auto; }
p,small { color:var(--text-secondary); line-height:1.65; }
.reading { padding:12px 0; border-bottom:1px solid var(--border-subtle); }
.reading span { width:52px; }
.reading div { flex:1; }
small { display:block; }
aside { background:var(--status-warning-soft); border-radius:7px; padding:12px; margin-top:12px; }
footer { margin-top:16px; justify-content:flex-end; }
footer button:last-child { background:#2460d3; color:white; }
@media(max-width:1160px){ .readings span:first-of-type { display:none; } }
@media(max-width:1090px){ .readings span:last-of-type { display:none; } }
@media(max-width:990px){ .readings span { display:none; } }
</style>
