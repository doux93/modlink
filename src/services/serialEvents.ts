import { observe } from "./modemReadings";
import { markRaw, toRaw } from "vue";
import type { Frame } from "../types";
import type { DeviceSession } from "../types/device";

export interface SerialError { port: string; generation: number; error: string }
interface Workspace {
  sessions: DeviceSession[];
  framesByPort: Record<string, Frame[]>;
  lastError: string;
  txBytes: number;
  rxBytes: number;
}
type Event = Frame | SerialError;
const LIMIT = 20000;

/** Buffer events only while their session is being registered; never infer a generation. */
export function createSerialEvents(workspace: Workspace) {
  let initializing = false;
  const opening = new Set<string>();
  const buffered = new Map<string, Event[]>();
  const bufferedWeight = new Map<string, number>();
  const encoder = new TextEncoder();
  // Publish one plain snapshot per port and IPC batch. Keep previously published
  // snapshots immutable so exports and device switches cannot race incoming data.
  const weights = new WeakMap<Frame[], number>();
  const cost = (frame: Frame) => frame.text.length + (frame.hex?.length ?? 0);
  function deliver(batch: Event[]) {
    const groups = new Map<string, Frame[]>();
    let rx = 0, tx = 0;
    for (const event of batch) {
      const session = workspace.sessions.find(s => s.port === event.port && s.generation === event.generation);
      if (!session) continue;
      if ("error" in event) {
        session.connected = false;
        workspace.lastError = `${event.port}: ${event.error}`;
        continue;
      }
      if (event.dir === "rx" && event.text.length <= 240 && event.text.includes("+")) {
        session.readings ??= {};
        observe(session.readings, event);
      }
      const frames = groups.get(event.port) ?? [];
      frames.push(event);
      groups.set(event.port, frames);
      const size = event.hex ? event.hex.replace(/\s/g, "").length / 2 : encoder.encode(event.text).length;
      if (event.dir === "tx") tx += size;
      else rx += size;
    }
    if (rx) workspace.rxBytes += rx;
    if (tx) workspace.txBytes += tx;
    for (const [port, incoming] of groups) {
      const old = toRaw(workspace.framesByPort[port] ?? []);
      let weight = weights.get(old) ?? old.reduce((sum, f) => sum + cost(f), 0);
      for (const frame of incoming) weight += cost(frame);
      let first = 0;
      while (first < old.length + incoming.length &&
        (old.length + incoming.length - first > LIMIT || weight > 8 * 1024 * 1024)) {
        weight -= cost(first < old.length ? old[first] : incoming[first - old.length]);
        first++;
      }
      const next = markRaw(first >= old.length ? incoming.slice(first - old.length) : old.slice(first).concat(incoming));
      weights.set(next, weight);
      workspace.framesByPort[port] = next;
    }
  }
  function receiveBatch(batch: Event[]) {
    const ready: Event[] = [];
    for (const event of batch) {
      if (!Number.isSafeInteger(event.generation) || event.generation <= 0) continue;
      if (initializing || opening.has(event.port)) {
        if (!buffered.has(event.port) && buffered.size >= 32) continue;
        const events = buffered.get(event.port) ?? [];
        // Preserve a disconnect even if a final batch follows it.
        let weight = (bufferedWeight.get(event.port) ?? 0) + ("error" in event ? 0 : cost(event));
        events.push(event);
        while (events.length > LIMIT || weight > 8 * 1024 * 1024) {
          const [removed] = events.splice(Math.max(0, events.findIndex(e => !("error" in e))), 1);
          if (!("error" in removed)) weight -= cost(removed);
        }
        bufferedWeight.set(event.port, weight);
        buffered.set(event.port, events);
      } else ready.push(event);
    }
    if (ready.length) deliver(ready);
  }
  function flush(port: string) {
    if (initializing || opening.has(port)) return;
    const events = buffered.get(port) ?? [];
    buffered.delete(port);
    bufferedWeight.delete(port);
    deliver(events);
  }
  return {
    receiveBatch,
    receive(event: Event) { receiveBatch([event]); },
    beginInit() { initializing = true; },
    endInit() { initializing = false; [...buffered.keys()].forEach(flush); },
    beginOpen(port: string) {
      if (opening.has(port)) throw new Error(`${port} 正在连接，请稍候`);
      opening.add(port);
    },
    endOpen(port: string) { opening.delete(port); flush(port); },
  };
}
