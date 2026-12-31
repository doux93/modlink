<script setup lang="ts">
import { ArrowUpRight, ArrowRight, Cable, BookOpen, History, FileText, ArchiveRestore, X, Cpu, FolderClock } from "@lucide/vue";
import { projects, removeProject } from "../../services/recentProjects";
import { useWorkspace } from "../../composables/useWorkspace";
import { useUiPrefs } from "../../composables/useUiPrefs";
import { useSerialStore } from "../../stores/serial";
const store = useSerialStore();
const { resume, connectDevice, openHistory, backupOpen } = useWorkspace();
const { activeView } = useUiPrefs();
const tasks = [
  {icon:FileText, name:"分析日志", hint:"从文件定位异常", run:()=>activeView.value="logs"},
  {icon:BookOpen, name:"查 AT 指令", hint:"语法、参数与示例", run:()=>activeView.value="kb"},
  {icon:History, name:"查看执行记录", hint:"回顾指令与响应", run:openHistory},
  {icon:ArchiveRestore, name:"备份与恢复", hint:"指令集与界面偏好", run:()=>backupOpen.value=true},
];
const when = (ts:number) => new Date(ts).toLocaleString("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"});
</script>
<template>
  <section class="desk">
    <div class="wrap">
      <div class="hero">
        <svg viewBox="0 0 360 210" aria-hidden="true" fill="none">
          <defs>
            <pattern id="grid" width="15" height="15" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r=".9" fill="currentColor" opacity=".3"/></pattern>
            <linearGradient id="tile" x2="1" y2="1"><stop stop-color="#498aff"/><stop offset="1" stop-color="#087e96"/></linearGradient>
          </defs>
          <rect width="360" height="210" fill="url(#grid)"/>
          <g stroke="currentColor" stroke-width="1.4" opacity=".46">
            <path d="M34 63H83L112 92H160M60 113H160M66 163H99L128 134H170M210 103H282L317 68H360M210 121H360M220 139H287L313 165H360"/>
            <circle cx="31" cy="63" r="3"/><circle cx="57" cy="113" r="3"/><circle cx="63" cy="163" r="3"/>
            <rect x="133" y="51" width="122" height="122" rx="28" stroke-dasharray="3 5"/>
          </g>
          <rect x="145" y="63" width="98" height="98" rx="23" fill="url(#tile)"/>
          <path d="M161 113h13l10-23 16 43 10-20h16" stroke="#fff" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>
          <path d="M248 46q18 0 18 18M248 34q30 0 30 30" stroke="#15adab" stroke-width="3.6" stroke-linecap="round"/>
        </svg>
        <div class="intro">
          <span class="eyebrow"><i/> ModuLink Studio</span>
          <h1>连接模组，开始调试</h1>
          <p>{{ store.ports.length ? '检测到 ' + store.ports.length + ' 个串口，连接后可识别型号并检查入网状态。' : '接入设备后选择 AT 口，或在离线状态下查指令、分析日志。' }}</p>
          <button class="connect" @click="connectDevice"><Cable :size="17"/>连接设备<ArrowRight :size="16"/></button>
        </div>
      </div>
      <template v-if="projects.length">
        <h3><FolderClock :size="17"/>最近项目 <small>打开后请核对端口</small></h3>
        <div class="recent">
          <div v-for="item in projects" :key="item.identity + item.label" class="card">
            <button class="open" @click="resume(item)">
              <Cpu :size="20"/>
              <span><b>{{ item.label || item.port }}</b><small>{{ item.port }}{{ item.log ? ' + ' + item.log : '' }} · {{ item.baud }} bps</small></span>
              <small>{{ when(item.time) }}</small>
            </button>
            <button class="remove" title="仅从最近项目移除" :aria-label="'移除最近项目 ' + (item.label || item.port)" @click="removeProject(item)"><X :size="15"/></button>
          </div>
        </div>
      </template>
      <h3>常用工具</h3>
      <div class="tasks">
        <button v-for="task in tasks" :key="task.name" class="card tool" :aria-label="task.name" @click="task.run">
          <span class="glyph"><component :is="task.icon" :size="19"/></span><ArrowUpRight class="arrow" :size="16"/>
          <b>{{ task.name }}</b><small>{{ task.hint }}</small>
        </button>
      </div>
      <p v-if="!projects.length" class="foot">成功连接后，这里会保留最近 6 个项目，方便下次继续调试。</p>
    </div>
  </section>
</template>
<style scoped>
.desk { flex:1; min-height:0; overflow:auto; container-type:inline-size; }
.wrap { max-width:1040px; margin:0 auto; padding: 10px 14px 20px; }
.hero { position:relative; isolation:isolate; overflow:hidden; border-radius:16px; border:1px solid var(--border-subtle); background:linear-gradient(110deg,var(--surface-raised),var(--brand-primary-soft) 74%,rgba(28,184,169,.12)); }
.hero > svg { position:absolute; height:100%; width:45%; top:0; right:0; color:var(--brand-primary); z-index:-1; }
.intro { width:65%; padding:clamp(22px,4cqw,48px); }
.eyebrow, h3,.connect, .open,.remove,.glyph { display:flex; align-items:center; gap:9px; }
.eyebrow { color:var(--brand-primary); font-size:12px; font-weight:650; letter-spacing:.06em; }
.eyebrow i { width:7px;height:7px;border-radius:50%;background:var(--brand-secondary); }
h1 { font-size:clamp(21px,3.1cqw,32px); margin:12px 0 7px; letter-spacing:-.02em; }
p,small { color:var(--text-secondary); line-height:1.6; font-size:13px; }
small { display:block; font-weight:400; font-size:12px; }
button { font:inherit; color:inherit; background:none; border:0; text-align:left; cursor:pointer; }
.connect { margin-top:20px; padding:10px 17px; border-radius:9px; color:white; background:#2460d3; font-size:14px; font-weight:600; box-shadow:0 3px 9px #1652ac2b; }
.connect:hover { background:#174cb3; }
h3 { font-size:15px; margin:25px 0 12px; }
h3 small { margin-left:auto; }
.tasks,.recent { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; }
.recent { grid-template-columns:repeat(2,minmax(0,1fr)); }
.card { position:relative; background:var(--surface-raised); border:1px solid var(--border-subtle); border-radius:12px; transition:border-color .15s; }
.card:hover, .card:focus-within { border-color:var(--brand-primary); }
.tool { padding:16px; }
.glyph { width:34px; height:34px; border-radius:10px; justify-content:center; background:var(--brand-primary-soft); color:var(--brand-primary); margin-bottom:13px; }
.tool:nth-child(2) .glyph { background:#0799921a; color:var(--brand-secondary); }
.tool:nth-child(3) .glyph { background:#9562e51a; color:#9872df; }
.arrow { position:absolute; right:14px; top:15px; color:var(--text-tertiary); }
b { display:block; font-size:14px; margin-bottom:3px; }
.open { width:100%; padding:14px 36px 14px 16px; gap:12px; }
.open svg { color:var(--brand-primary); flex:none; }
.open span { flex:1; min-width:0; }
.open b,.open small { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.remove { position:absolute; right:6px; top:50%; transform:translateY(-50%); padding:6px; color:var(--text-tertiary); }
.remove:hover { color:var(--status-danger); }
.foot { margin:18px 0; font-size:12px; }
@container (max-width:740px) { .recent { grid-template-columns:1fr; } .tasks { grid-template-columns:repeat(2,minmax(0,1fr)); } .wrap { padding:4px; } .intro { width:73%; } .hero > svg { right:-7%; } }
@container (max-width:480px) { .intro { width:100%; } .hero > svg { display:none; } .open>small {display:none;} }
</style>
