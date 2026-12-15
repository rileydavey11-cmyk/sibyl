// Workers Builds runs from this folder. Publish the real Zenith client and
// prerendered routes, never a checkout, environment file or server bundle.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../../", import.meta.url));
const web = join(root, "apps/web");
const output = join(root, "deploy/zenith-droid/assets");
if (!process.argv.includes("--collect-only")) {
  const pnpm = (filter, ...args) => execFileSync("npx", ["--yes", "pnpm@11.7.0", "--filter", filter, ...args], {
    cwd: root, stdio: "inherit",
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", NEXT_PUBLIC_ZENITH_WORKER: "1", NEXT_PUBLIC_GATEWAY_WS_URL: "", NEXT_PUBLIC_GATEWAY_HTTP_URL: "" }
  });
  pnpm("@open-gpt-live/web...", "--filter", "open-gpt-live", "install", "--frozen-lockfile", "--ignore-scripts");
  pnpm("@open-gpt-live/web", "exec", "next", "build");
}
const rendered = join(web, ".next/server/app");
rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
cpSync(join(web, ".next/static"), join(output, "_next/static"), { recursive: true, filter: path => !path.endsWith(".map") });
for (const file of ["brand/zenith.png", "vad-worklet.js"]) cpSync(join(web, "public", file), join(output, file));
for (const file of ["manifest.webmanifest", "apple-icon.png", "icon.png"]) cpSync(join(rendered, file + ".body"), join(output, file));
for (const file of readdirSync(rendered, { recursive: true })) {
  if (!/\.(html|rsc)$/.test(file)) continue;
  cpSync(join(rendered, file), join(output, file));
}
for (const file of ["index.html", "index.rsc", "agents.html", "agents.rsc", "calendar.html", "daily.html", "mail.html", "settings/models.html"]) {
  if (!statSync(join(output, file)).size) throw new Error("Missing " + file);
}
