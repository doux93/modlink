// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { mount, flushPromises } from "@vue/test-utils";
import { NDialogProvider, NMessageProvider } from "naive-ui";
import { h } from "vue";
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => false,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => vi.fn()),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));
import Console from "../../src/views/Console.vue";
import { useSerialStore } from "../../src/stores/serial";
it("keeps the next draft and sends only once while awaiting a reply", async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const s = useSerialStore();
  s.listening = true;
  s.sessions = [
    {
      port: "COM1",
      generation: 1,
      connected: true,
      baud: 115200,
      firmware: "",
      profileId: "",
    },
  ];
  s.activePort = "COM1";
  let resolve!: () => void;
  const pending = new Promise<void>((r) => {
    resolve = r;
  });
  const write = vi.spyOn(s, "write").mockReturnValue(pending);
  const w = mount(
    {
      render: () =>
        h(NDialogProvider, {}, () => h(NMessageProvider, {}, () => h(Console))),
    },
    { global: { plugins: [pinia] } },
  );
  const field = w.get(".input-bar textarea");
  await field.setValue("AT+CSQ");
  await field.trigger("keydown", { key: "Enter" });
  await field.trigger("keydown", { key: "Enter" });
  await field.setValue("AT+CGMR");
  resolve();
  await flushPromises();
  await flushPromises();
  expect.soft(field.element.value).toBe("AT+CGMR");
  expect.soft(write).toHaveBeenCalledTimes(1);
  w.unmount();
});
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { createSerialEvents } from "../../src/services/serialEvents";
it("offers export of the last visible log after a simulated disconnect", async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const s = useSerialStore();
  s.listening = true;
  s.sessions = [
    {
      port: "COM1",
      generation: 1,
      connected: true,
      baud: 115200,
      firmware: "",
      profileId: "",
    },
  ];
  s.activePort = "COM1";
  const router = createSerialEvents(s);
  router.receive({
    seq: 1,
    ts: 1,
    port: "COM1",
    generation: 1,
    kind: "response",
    dir: "rx",
    text: "last log before disconnect",
  });
  router.receive({ port: "COM1", generation: 1, error: "disconnected" });
  const w = mount(
    {
      render: () =>
        h(NDialogProvider, {}, () => h(NMessageProvider, {}, () => h(Console))),
    },
    { global: { plugins: [pinia] } },
  );
  expect(w.text()).toContain("last log before disconnect");
  const button = w.findAll("button").find((b) => b.text() === "保存日志")!;
  vi.mocked(save).mockResolvedValueOnce("C:/snapshot.log");
  await button.trigger("click");
  await flushPromises();
  expect(invoke).toHaveBeenCalledWith("save_text_file", {
    path: "C:/snapshot.log",
    content: "[1] << last log before disconnect\n",
  });
  expect.soft(save).toHaveBeenCalledTimes(1);
  w.unmount();
});
it("keeps ordered, bounded snapshots over a million frames across four ports", () => {
  const store = useSerialStore(createPinia());
  const ports = ["COM1", "COM2", "COM3", "COM4"];
  store.sessions = ports.map((port) => ({
    port,
    generation: 1,
    connected: true,
    baud: 115200,
    firmware: "",
    profileId: "",
  }));
  const router = createSerialEvents(store);
  const frame = (seq: number, port: string) => ({
    seq,
    ts: 1,
    port,
    generation: 1,
    kind: "response" as const,
    dir: "rx" as const,
    text: "OK",
  });
  const timings: number[] = [];
  for (const port of ports) {
    for (let i = 0; i < 250000; i += 256) {
      router.receiveBatch(
        Array.from({ length: Math.min(256, 250000 - i) }, (_, j) =>
          frame(i + j, port),
        ),
      );
    }
    const old = store.framesByPort[port];
    expect(old.length).toBe(20000);
    expect(old[0].seq).toBe(230000);
    const batch = Array.from({ length: 64 }, (_, i) => frame(250000 + i, port));
    const start = performance.now();
    router.receiveBatch(batch);
    timings.push(performance.now() - start);
    expect(old[0].seq).toBe(230000);
    expect(store.framesByPort[port][0].seq).toBe(230064);
  }
  console.log("64-frame batches at capacity (ms)", timings);
  expect(store.rxBytes).toBe(4 * 250064 * 2);
}, 30000);
