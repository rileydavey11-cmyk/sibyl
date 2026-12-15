# Sourced by Start Zenith.command after it locates Node and the gateway dependencies.
setup_remote_droid() {
  local url token answer
  echo 'Enter your OWN Cloudflare Worker address, e.g. https://zenith-droid.example.workers.dev'
  IFS= read -r -p 'Worker URL: ' url
  url=${url%/}
  if [[ ! "$url" =~ ^https://zenith-droid\.[a-z0-9-]+\.workers\.dev$ ]]; then
    echo 'Expected the HTTPS zenith-droid.workers.dev address with your account subdomain.'
    return 1
  fi
  token=$(node --env-file=.env -e '
    const { SIBYL_DROID_REMOTE_URL, ZENITH_DROID_TOKEN } = process.env;
    const reuse = SIBYL_DROID_REMOTE_URL === process.argv[1] && /^[a-f0-9]{64}$/.test(ZENITH_DROID_TOKEN);
    console.log(reuse ? ZENITH_DROID_TOKEN : require("node:crypto").randomBytes(32).toString("hex"));
  ' "$url")
  printf '%s' "$token" | pbcopy
  echo 'Copied a private token. Paste it into the Worker runtime Secret ZENITH_DROID_TOKEN.'
  echo 'Add FACTORY_API_KEY as another Secret. Set DROID_MODELS and one dedicated Factory target.'
  echo 'Save and deploy the changes. Keep all keys and tokens private.'
  while true; do
    IFS= read -r -p 'Return to check access without sending a prompt, or q to quit: ' answer
    [[ "$answer" != q ]] || return 0
    if (cd apps/gateway && SIBYL_DROID_REMOTE_URL="$url" ZENITH_DROID_TOKEN="$token" \
      node --import tsx --input-type=module -e '
        import { remoteDroid } from "./src/remote-droid.ts";
        try {
          const models = await remoteDroid(process.env).listModels(true);
          console.log("Session list and target accessible. Configured models:", models.map(m => m.label).join(", "));
        } catch (error) {
          console.error(error.message);
          process.exitCode = 1;
        }
      '); then break; fi
    echo 'Check the Worker settings. No Zenith settings were changed.'
    printf '%s' "$token" | pbcopy
    echo 'The same Worker token is back on your clipboard.'
  done
  echo 'Execution, reading replies and ChatGPT billing are still unverified.'
  echo 'Remote Droid sends conversation history to Factory and may cost extra.'
  echo 'Use an isolated computer with no repositories, connectors or credentials.'
  IFS= read -r -p 'Enable remote Droid for this personal Zenith server? [y/N] ' answer
  case "$answer" in
    y|Y|yes|Yes|YES)
      save_setting SIBYL_DROID_REMOTE_URL "$url"
      save_setting ZENITH_DROID_TOKEN "$token"
      save_setting SIBYL_DROID remote
      echo 'Restart Zenith. Choose a remote model and try a new, non-sensitive chat.'
      echo 'To restore local Droid, run Connect Droid.command and restart Zenith.'
      ;;
    *) echo 'No Zenith settings changed.' ;;
  esac
}
