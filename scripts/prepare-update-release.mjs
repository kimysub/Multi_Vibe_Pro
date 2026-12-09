#!/usr/bin/env node
// CI helper for the rolling `latest` release: copies the signed Windows
// installers to space-free names and writes latest.json, the manifest the
// in-app updater reads from
//   https://github.com/<repo>/releases/download/latest/latest.json
//
// Usage: node scripts/prepare-update-release.mjs <version> <repo> <outDir>
// Expects `npm run tauri build` with createUpdaterArtifacts, so each installer
// has a matching `.sig` next to it.

import fs from "node:fs";
import path from "node:path";

const [version, repo, outDir] = process.argv.slice(2);
if (!version || !repo || !outDir) {
  console.error("usage: prepare-update-release.mjs <version> <repo> <outDir>");
  process.exit(2);
}

const bundle = "src-tauri/target/release/bundle";
const pick = (dir, suffix) => {
  const files = fs.readdirSync(path.join(bundle, dir)).filter((f) => f.endsWith(suffix));
  if (files.length !== 1) throw new Error(`expected one *${suffix} in ${dir}, found ${files.length}`);
  return path.join(bundle, dir, files[0]);
};

fs.mkdirSync(outDir, { recursive: true });
const base = `https://github.com/${repo}/releases/download/latest`;
const platforms = {};
for (const [kind, dir, suffix, name] of [
  ["nsis", "nsis", "-setup.exe", `MultiVibePro_${version}_x64-setup.exe`],
  ["msi", "msi", ".msi", `MultiVibePro_${version}_x64_en-US.msi`],
]) {
  const installer = pick(dir, suffix);
  const sigPath = `${installer}.sig`;
  if (!fs.existsSync(sigPath)) throw new Error(`missing signature ${sigPath} (is TAURI_SIGNING_PRIVATE_KEY set?)`);
  fs.copyFileSync(installer, path.join(outDir, name));
  const entry = { signature: fs.readFileSync(sigPath, "utf8").trim(), url: `${base}/${name}` };
  platforms[`windows-x86_64-${kind}`] = entry;
  // Installs that do not report an installer kind fall back to the NSIS build.
  if (kind === "nsis") platforms["windows-x86_64"] = entry;
}

const manifest = {
  version,
  notes: `Rolling build ${version}`,
  pub_date: new Date().toISOString(),
  platforms,
};
fs.writeFileSync(path.join(outDir, "latest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`wrote ${path.join(outDir, "latest.json")} for ${version}`);
