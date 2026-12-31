/** A headless browser with software WebGL2. Uses CHROME_PATH when set, otherwise the packaged Chromium. */
import chromium from "@sparticuz/chromium";
import { chromium as pw, type Browser } from "playwright-core";
import { brotliDecompressSync } from "node:zlib";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export async function launch(): Promise<Browser> {
  let path = process.env.CHROME_PATH, env = process.env as Record<string, string>;
  if (!path) {
    path = await chromium.executablePath(); const dir = dirname(path), bin = join(dirname(fileURLToPath(import.meta.resolve("@sparticuz/chromium"))), ".."), libs = join(dir, "gn-chromium-libs");
    if (!existsSync(join(libs, "done"))) { mkdirSync(libs, { recursive: true }); const packs = [join(bin, "bin"), join(bin, "../bin")].find(existsSync)!; for (const f of ["al2023.tar.br", "swiftshader.tar.br"]) { const tar = join(libs, f.replace(".br", "")); writeFileSync(tar, brotliDecompressSync(readFileSync(join(packs, f)))); execFileSync("tar", ["-xf", tar, "-C", libs]); } if (existsSync(join(libs, "lib"))) for (const f of readdirSync(join(libs, "lib"))) cpSync(join(libs, "lib", f), join(libs, f)); for (const f of readdirSync(libs)) if (/\.so|\.json$/.test(f)) cpSync(join(libs, f), join(dir, f)); writeFileSync(join(libs, "done"), ""); }
    env = { ...env, LD_LIBRARY_PATH: [libs, env.LD_LIBRARY_PATH].filter(Boolean).join(":") };
  }
  return pw.launch({ executablePath: path, env, headless: true, args: ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-dev-shm-usage", "--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
}
