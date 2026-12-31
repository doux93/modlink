import { computed, reactive, shallowRef, watch } from "vue";
import { useSerialStore, type SessionInfo } from "../stores/serial";
import { saveDisplay } from "../services/recentProjects";
import { makeFilter, newFilter } from "../utils/consoleFrames";
import type { Frame } from "../types";

function createWorkspace(generation = 0) {
  return reactive({
    generation, filter: newFilter(), advanced: false, input: "", sendHex: false,
    appendNewline: true, history: [] as string[], historyIndex: -1, draft: "",
    showTime: true, showHex: false, autoScroll: true, logAutoScroll: true, revision: 0,
  });
}

export function useConsoleSession() {
  const store = useSerialStore();
  const workspaces = new WeakMap<SessionInfo, ReturnType<typeof createWorkspace>>();
  const empty = createWorkspace();
  const workspace = computed(() => {
    const session = store.activeSession;
    if (!session) return empty;
    let state = workspaces.get(session);
    if (!state || state.generation !== session.generation) {
      state = createWorkspace(session.generation);
      workspaces.set(session, state);
    }
    return state;
  });
  watch(() => store.activeSession?.project, project => {
    if (project) {
      workspace.value.showTime = project.showTime;
      workspace.value.showHex = project.showHex;
    }
  }, { immediate: true, flush: "sync" });
  watch(() => [workspace.value.showTime, workspace.value.showHex], () => {
    const project = store.activeSession?.project;
    if (project) saveDisplay(project, workspace.value.showTime, workspace.value.showHex);
  });
  const sessionKey = computed(() => `${store.activePort}:${store.activeSession?.generation}`);
  const devices = computed(() => store.sessions.filter(s =>
    !store.deviceGroups.some(g => g.logPort === s.port) && s.connected && !s.closing));
  const options = computed(() => devices.value.filter(s => s.port !== store.activePort));
  const compare = shallowRef("");
  const secondary = computed(() => compare.value || store.activeDeviceGroup?.logPort || "");
  const secondaryKey = computed(() => `${secondary.value}:${store.sessions.find(s => s.port === secondary.value)?.generation}`);
  const snapshot = shallowRef<{ main: Frame[]; side: Frame[] }>();
  const freeze = () => {
    snapshot.value = snapshot.value ? undefined : {
      main: store.activeFrames, side: store.framesByPort[secondary.value] ?? [],
    };
  };
  watch(sessionKey, () => { compare.value = ""; }, { flush: "sync" });
  watch(options, list => {
    if (!list.some(s => s.port === compare.value)) compare.value = "";
  });
  watch([sessionKey, secondaryKey], () => { snapshot.value = undefined; }, { flush: "sync" });
  const filter = computed(() => makeFilter(workspace.value.filter));
  const source = computed(() => snapshot.value?.main ?? store.activeFrames);
  const displayedFrames = computed(() => filter.value(source.value));
  const logFrames = computed(() => filter.value(snapshot.value?.side ?? store.framesByPort[secondary.value] ?? []));
  const filtered = computed(() => Object.values(workspace.value.filter).some(value => value.trim()));
  return {
    workspace, sessionKey, devices, options, compare, secondary, secondaryKey,
    snapshot, freeze, source, displayedFrames, logFrames, filtered,
  };
}
