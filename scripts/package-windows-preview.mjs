import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const gnu = process.env.MODULINK_GNU_PREVIEW === "1";
const source = path.join(root, "src-tauri/target", gnu ? "x86_64-pc-windows-gnu/debug" : "release");
const { version } = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const destination = path.join(root, "artifacts/windows-preview");
await rm(destination, { recursive: true, force: true });
await mkdir(destination, { recursive: true });
await cp(path.join(source, "modulink-studio.exe"), path.join(destination, "modulink-studio.exe"));
if (gnu) {
  await cp(path.join(source, "WebView2Loader.dll"), path.join(destination, "WebView2Loader.dll"));
} else {
  const dir = path.join(source, "bundle/nsis");
  const setups = (await readdir(dir)).filter(n => n.includes(version) && n.endsWith("-setup.exe"));
  if (setups.length !== 1) throw new Error("Missing or ambiguous Windows installer");
  await cp(path.join(dir, setups[0]), path.join(destination, "ModuLink-Setup.exe"));
}
await cp(path.join(root, `docs/stability-${version}.md`), path.join(destination, "TESTING.md"));
// Use the resources produced by Tauri, not repository fallbacks.
await cp(path.join(source, "_up_/data"), path.join(destination, "data"), { recursive: true });
if (!(await readdir(path.join(destination, "data/profiles"))).length) throw new Error("Missing module profiles");
await readFile(path.join(destination, "data/kb_index/manual_topics_public.jsonl"));

const files = {};
async function hashDirectory(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) await hashDirectory(file);
    else files[path.relative(destination, file).replaceAll("\\", "/")] = createHash("sha256").update(await readFile(file)).digest("hex");
  }
}
await hashDirectory(destination);
await writeFile(path.join(destination, "build-info.json"), JSON.stringify({ commit: process.env.GITHUB_SHA ?? "local", configuration: gnu ? "debug" : "release", version, files }, null, 2));
await writeFile(path.join(destination, "README.txt"), `ModuLink Studio ${version} Windows x64 测试版\n\n完整解压后选择一种方式运行。\n${gnu ? "" : "安装版请运行 ModuLink-Setup.exe，仅供当前用户使用。\n"}免安装版请运行 modulink-studio.exe，保留旁边的 data 文件夹。\n需要 Windows x64 和 Microsoft Edge WebView2 Runtime。\n这是未签名的测试版，尚未完成真实串口设备验收。请先退出旧版并备份重要数据。\n用户设置、快捷指令和数据库保存在 Windows 应用数据目录，包内不含 API key。\n断线后可导出缓存。连接时可选本地明文日志，每次连接最多保留最近 8 卷，每卷约 8 MiB。请妥善保管并按需清理。\n提交：${process.env.GITHUB_SHA ?? "local"}\n`);
console.log(JSON.stringify({ directory: destination, files: Object.keys(files).length }));
