import { ref, watch, type Ref } from "vue";

// Both test views stay mounted under KeepAlive. Idle pages need no timer.
export function useRunClock(running: Ref<boolean>) {
  const now = ref(Date.now());
  watch(running, (active, _, cleanup) => {
    if (!active) return;
    now.value = Date.now();
    const timer = window.setInterval(() => { now.value = Date.now(); }, 250);
    cleanup(() => window.clearInterval(timer));
  }, { flush: "sync" });
  return now;
}
