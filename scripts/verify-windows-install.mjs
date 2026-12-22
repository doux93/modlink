import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const release = fileURLToPath(new URL("../artifacts/windows-preview/", import.meta.url));
const target = process.argv[2];
assert(target && path.isAbsolute(target), "Supply the absolute installation path");
const manifest = JSON.parse(await readFile(path.join(release, "build-info.json"), "utf8"));
const hash = b => createHash("sha256").update(b).digest("hex");
const portable = await readFile(path.join(release, "modulink-studio.exe"));
assert.equal(hash(portable), manifest.files["modulink-studio.exe"]);

// Tauri bundler patches the first UNK token before building NSIS, then
// restores the portable binary. Reproduce this in memory only and compare
// every byte, including the marker itself. No other differences are allowed.
const marker = portable.indexOf("__TAURI_BUNDLE_TYPE_VAR_UNK");
assert(marker >= 0, "Expected the portable Tauri bundle marker");
const expected = Buffer.from(portable);
expected.write("__TAURI_BUNDLE_TYPE_VAR_NSS", marker, "ascii");
const installed = await readFile(path.join(target, "modulink-studio.exe"));
assert.equal(hash(installed), hash(expected), "Unexpected installed binary difference");
let resources = 0;
const direct = await access(path.join(target, "data/profiles")).then(() => true, () => false);
const base = direct ? target : path.join(target, "_up_");
for (const [name, sum] of Object.entries(manifest.files)) {
  if (!name.startsWith("data/")) continue;
  assert.equal(hash(await readFile(path.join(base, name))), sum, name);
  resources++;
}
assert(manifest.files["data/diagnostics/network_attach.yaml"]);
console.log("Verified installed binary and diagnostics", { resources, installedSha256: hash(installed) });
