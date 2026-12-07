import { createHash } from "node:crypto";
import { copyFile, cp, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = join(root, "public", "wasmtex");
const version = "2025";
const upstream = "https://corca-ai.github.io/wasmtex/wasmtex/2025/";

async function download(name) {
  const response = await fetch(new URL(name, upstream), { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`WasmTex asset ${name} returned HTTP ${response.status}.`);
  return Buffer.from(await response.arrayBuffer());
}

const manifestBytes = await download("manifest.json");
const manifest = JSON.parse(manifestBytes);
if (manifest.version !== version || manifest.legal?.releaseStatus !== "release-cleared" ||
    !Array.isArray(manifest.files) || !manifest.files.length) {
  throw new Error("WasmTex did not publish a valid engine manifest.");
}

await mkdir(output, { recursive: true });
const staging = await mkdtemp(join(output, ".download-"));
try {
  for (let offset = 0; offset < manifest.files.length; offset += 8) {
    const batch = manifest.files.slice(offset, offset + 8);
    const results = await Promise.allSettled(batch.map(async ({ name, sha256, bytes }) => {
      if (!/^[\w.-]+$/.test(name) || name === "." || name === "..") {
        throw new Error("Invalid filename in the WasmTex manifest.");
      }
      const asset = await download(name);
      const digest = createHash("sha256").update(asset).digest("hex");
      if (asset.length !== bytes || digest !== sha256) {
        throw new Error(`WasmTex asset ${name} failed verification.`);
      }
      await writeFile(join(staging, name), asset);
    }));
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
  }
  await writeFile(join(staging, "manifest.json"), manifestBytes);
  const sdk = join(root, "node_modules", "wasmtex");
  await copyFile(join(sdk, "THIRD_PARTY_NOTICES.md"), join(staging, "THIRD_PARTY_NOTICES.md"));
  await copyFile(join(sdk, "docs", "licensing.md"), join(staging, "licensing.md"));
  await cp(join(sdk, "LICENSES"), join(staging, "LICENSES"), { recursive: true });
  await copyFile(join(sdk, "LICENSE"), join(staging, "LICENSE"));
  await rm(join(output, version), { recursive: true, force: true });
  await rename(staging, join(output, version));
  console.log(`Verified ${manifest.files.length} WasmTex engine assets (${manifest.releaseId}).`);
} finally {
  await rm(staging, { recursive: true, force: true });
}
