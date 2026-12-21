import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from "vue";
import type { Frame } from "../types";

// Measure wrapped lines by block. Only visible blocks and one guard block on
// either side need DOM nodes. Measurements never retain evicted frames.
const SIZE = 32;
export function useFrameWindow(
  viewport: Ref<HTMLElement | undefined>,
  props: { frames: readonly Frame[]; fontSize: number; showTime: boolean; showHex: boolean; sourceKey: string },
  follow: () => void,
) {
  const top = ref(0);
  const height = ref(640);
  const width = ref(0);
  const version = ref(0);
  const measurements = computed(() => {
    void [width.value, props.fontSize, props.showTime, props.showHex, props.sourceKey];
    return new WeakMap<Frame, { last: Frame; height: number }>();
  });
  const offsets = computed(() => {
    void version.value;
    const frames = props.frames;
    const cache = measurements.value;
    const estimate = props.fontSize * 1.55;
    const result = [0];
    for (let i = 0; i < frames.length; i += SIZE) {
      const end = Math.min(frames.length, i + SIZE);
      const saved = cache.get(frames[i]);
      const size = saved && saved.last === frames[end - 1] ? saved.height : (end - i) * estimate;
      result.push(result[result.length - 1] + size);
    }
    return result;
  });
  const range = computed(() => {
    const sums = offsets.value;
    let start = 0;
    while (start + 2 < sums.length && sums[start + 2] < top.value) start++;
    let end = start;
    while (end + 1 < sums.length && sums[end] < top.value + height.value) end++;
    end = Math.min(sums.length - 1, end + 1);
    return { start, end, before: sums[start], after: sums[sums.length - 1] - sums[end] };
  });
  const blocks = computed(() => {
    const result = [];
    for (let i = range.value.start; i < range.value.end; i++) {
      result.push(props.frames.slice(i * SIZE, (i + 1) * SIZE));
    }
    return result;
  });
  function scroll() {
    top.value = viewport.value?.scrollTop ?? 0;
  }
  function measure() {
    const el = viewport.value;
    if (!el?.clientHeight) return;
    height.value = el.clientHeight;
    width.value = el.clientWidth;
    let changed = false;
    const cache = measurements.value;
    el.querySelectorAll<HTMLElement>(".frame-block").forEach((child, index) => {
      const block = blocks.value[index];
      if (!block?.length) return;
      const last = block[block.length - 1];
      const size = child.getBoundingClientRect().height;
      const saved = cache.get(block[0]);
      if (size && (saved?.height !== size || saved.last !== last)) {
        cache.set(block[0], { last, height: size });
        changed = true;
      }
    });
    if (changed) version.value++;
  }
  let observer: ResizeObserver | undefined;
  onMounted(() => {
    observer = new ResizeObserver(() => { measure(); follow(); });
    if (viewport.value) observer.observe(viewport.value);
  });
  watch(blocks, measure, { flush: "post" });
  watch(() => offsets.value[offsets.value.length - 1], () => {
    const el = viewport.value;
    if (el?.clientHeight && el.scrollTop + el.clientHeight < el.scrollHeight - 1) follow();
  }, { flush: "post" });
  onBeforeUnmount(() => observer?.disconnect());
  return { blocks, range, scroll };
}
