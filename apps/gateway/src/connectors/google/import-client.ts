/** Local Mac setup only. No HTTP endpoint, arguments containing secrets or plaintext .env entries. */
import { readFileSync } from "node:fs";
import { DEFAULT_OWNER_ID as ownerId, ownerPrincipal } from "@open-gpt-live/core";
import { openStore } from "@open-gpt-live/store";
import { loadProjectEnvironment } from "../../environment.js";
import { loadOrgKey } from "../../secrets/crypto.js";
import { SecretVault } from "../../secrets/vault.js";
import { installConnectors } from "../index.js";
import { personalCallbackAllowed } from "./personal.js";

async function main() {
  loadProjectEnvironment();
  const env = process.env;
  if (env.SIBYL_MODE === "hosted" || env.SIBYL_STORAGE === "memory") throw new Error();
  const log = () => {};
  const { store } = openStore(env);
  try {
    if (!(await store.identity.users.count(ownerId))) {
      console.error("First create your Zenith owner account on the Mac at http://localhost:3000/setup.");
      process.exitCode = 1;
      return;
    }
    const [, , file, base] = process.argv;
    if (!file || !base) throw new Error();
    const callback = base + "/api/connectors/oauth/callback";
    const client = JSON.parse(readFileSync(file, "utf8")).web;
    if (
      !personalCallbackAllowed(callback, base === "http://localhost:8787" ? undefined : base) ||
      !Array.isArray(client?.redirect_uris) ||
      !client.redirect_uris.includes(callback)
    ) {
      console.error("The Google Web client JSON must include this exact authorised redirect URI\n" + callback);
      process.exitCode = 1;
      return;
    }
    if (!client.client_id?.endsWith(".apps.googleusercontent.com") || !client.client_secret) throw new Error();
    const key = loadOrgKey(env, ownerId);
    const vault = new SecretVault({ store, key, log });
    const service = await installConnectors({ store, ownerId, key, vault, env, log });
    if (!service) throw new Error();
    try {
      await service.setApp(ownerPrincipal(ownerId, "local"), "google", {
        clientId: client.client_id,
        clientSecret: client.client_secret
      });
    } finally {
      service.close();
      vault.close();
    }
  } finally {
    await store.close();
  }
}
main().catch(() => {
  console.error("Could not import the Google Web application JSON. Check the selected file and Zenith vault.");
  process.exitCode = 1;
});
