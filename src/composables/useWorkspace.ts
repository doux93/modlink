import type { Project } from "../services/recentProjects";
import { ref, shallowRef } from "vue";

// Shared entry points: every page opens the same connection panel/history drawer.
const connectionOpen = ref(false);
const historyOpen = ref(false);
const project = shallowRef<Project>();
const commandRequest = shallowRef<{ command:string; port:string; generation:number }>();
const backupOpen = ref(false);
export function useWorkspace() {
  return {
    connectionOpen, historyOpen, backupOpen, project, commandRequest,
    resume: (item: Project) => { project.value = item; connectionOpen.value = true; },
    connectDevice: () => { project.value = undefined; connectionOpen.value = true; },
    openHistory: () => { historyOpen.value = true; },
  };
}
