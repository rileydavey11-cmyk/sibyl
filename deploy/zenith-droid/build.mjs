// Workers Builds runs from this folder. CloudWorkspace renders the pages inside
// the common app layout. Don't ship the Node app's admin, signup and tool pages
// (or load their JavaScript when someone refreshes an iPhone tab).
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { basename, join } from "node:path";

const root = fileURLToPath(new URL("../../", import.meta.url));
const web = join(root, "apps/web");
const output = join(root, "deploy/zenith-droid/assets");
const screens = ["mail", "calendar", "daily", "meetings", "agents", "library", "settings", "inbox", "integrations"];
const icons = ["manifest.webmanifest", "apple-icon.png", "icon.png"];

function collect(project) {
  const rendered = join(project, ".next/server/app");
  const pages = ["index", ...screens].flatMap(name => [name + ".html", name + ".rsc"]);
  for (const file of pages) {
    if (!statSync(join(rendered, file)).size) throw new Error("Missing " + file);
  }
  rmSync(output, { recursive: true, force: true });
  mkdirSync(output, { recursive: true });
  cpSync(join(project, ".next/static"), join(output, "_next/static"), {
    recursive: true, filter: path => !path.endsWith(".map")
  });
  cpSync(join(web, "public/brand/zenith.png"), join(output, "brand/zenith.png"));
  for (const file of icons) cpSync(join(rendered, file + ".body"), join(output, file));
  for (const file of pages) cpSync(join(rendered, file), join(output, file));
}

if (process.argv.includes("--collect-only")) {
  collect(web);
} else {
  if (!process.argv.includes("--skip-install")) {
    execFileSync("npx", ["--yes", "pnpm@11.7.0", "--filter", "@open-gpt-live/web...", "--filter", "open-gpt-live",
      "install", "--frozen-lockfile", "--ignore-scripts"], { cwd: root, stdio: "inherit" });
  }

  // Use a temporary sibling so relative imports and workspace dependencies
  // resolve as usual. Never edit the checkout or the local app's .next cache.
  const project = mkdtempSync(join(root, "apps/.zenith-"));
  try {
    symlinkSync(join(web, "node_modules"), join(project, "node_modules"), "junction");
    for (const name of ["components", "features", "lib", "screens", "package.json", "tsconfig.json", "next.config.mjs"]) {
      cpSync(join(web, name), join(project, name), { recursive: true });
    }
    // Retain shared helpers colocated with the Node pages for type checking.
    cpSync(join(web, "app"), join(project, "app"), {
      recursive: true, filter: path => basename(path) !== "page.tsx" || path === join(web, "app/page.tsx")
    });
    // The same empty page as Ask Me lets the shell own every supported route.
    for (const name of screens) cpSync(join(web, "app/page.tsx"), join(project, "app", name, "page.tsx"));
    execFileSync(process.execPath, [join(web, "node_modules/next/dist/bin/next"), "build"], {
      cwd: project, stdio: "inherit",
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", NEXT_PUBLIC_ZENITH_WORKER: "1", NEXT_PUBLIC_GATEWAY_WS_URL: "", NEXT_PUBLIC_GATEWAY_HTTP_URL: "" }
    });
    collect(project);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}
