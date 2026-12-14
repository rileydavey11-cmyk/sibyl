# Sourced by Start Zenith.command after Node and dependencies are ready.
# Serve only inside the user's tailnet. Never enable public Funnel.
setup_zenith_google() {
  local app gateway ts dns json_path
  if [[ "$1" != --google-tailscale ]]; then
    app=http://localhost:3000
    gateway=http://localhost:8787
  else
    ts=$(command -v tailscale || true)
    if [[ -z "$ts" ]]; then ts=/Applications/Tailscale.app/Contents/MacOS/Tailscale; fi
    if [[ ! -x "$ts" ]]; then
      echo "Install Tailscale on your Mac and iPhone and sign into the same private network first."
      echo "https://tailscale.com/download"
      return 1
    fi
    dns=$("$ts" status --json | node -e '
      const s = JSON.parse(require("fs").readFileSync(0,"utf8"));
      const dns = s.Self?.DNSName?.replace(/\.$/,"");
      if(s.BackendState!=="Running" || !/^[a-z0-9-]+\.[a-z0-9.-]+\.ts\.net$/i.test(dns)) {
        console.error("Sign into Tailscale on the Mac and enable MagicDNS first."); process.exit(1);
      }
      console.log(dns);')
    app="https://$dns"
    gateway="https://$dns:8443"
    # Don't overwrite other services on this Mac or reuse a public route.
    "$ts" serve status --json | node -e '
      const s=JSON.parse(require("fs").readFileSync(0,"utf8")||"{}") || {};
      for (const [port,target] of [[443,3000],[8443,8787]]) {
        const addr=process.argv[1]+":"+port;
        const existing=s.Web?.[addr]?.Handlers?.["/"]?.Proxy;
        if(s.AllowFunnel?.[addr] || (s.TCP?.[port] && existing!=="http://127.0.0.1:"+target)) {
          console.error("A different Tailscale service already uses "+addr+". No changes made.");process.exit(1);
        }
      }' "$dns"
  fi

  echo "Use Google Personal mode with the account whose Gmail and Calendar you want in Zenith."
  echo "https://console.cloud.google.com/auth/overview/personal"
  echo "Create a Web application OAuth client with this exact authorised redirect URI"
  echo "$gateway/api/connectors/oauth/callback"
  printf '%s' "$gateway/api/connectors/oauth/callback" | pbcopy
  echo "Copied the callback to your clipboard."
  echo "Enable the Gmail and Google Calendar APIs in this same project."
  echo "Download the Web client JSON outside this repository. Press Return to select it."
  read -r
  json_path=$(osascript -e 'POSIX path of (choose file with prompt "Select the downloaded Google OAuth Web client JSON")')
  (cd apps/gateway && node --import tsx src/connectors/google/import-client.ts "$json_path" "$gateway")
  echo "Saved to the encrypted Zenith vault. Remove the downloaded JSON from Downloads."
  if [[ "$1" != --google-tailscale ]]; then
    save_setting SIBYL_PUBLIC_GATEWAY_URL ""
    save_setting ALLOWED_ORIGINS "$app"
  else
    save_setting SIBYL_PUBLIC_GATEWAY_URL "$gateway"
    save_setting ALLOWED_ORIGINS "$app,http://localhost:3000"
  fi
  save_setting SIBYL_APP_URL "$app"
  save_setting GATEWAY_HOST 127.0.0.1
  save_setting NEXT_PUBLIC_GATEWAY_HTTP_URL "$gateway"
  save_setting NEXT_PUBLIC_GATEWAY_WS_URL "${gateway/http/ws}"
  if [[ "$1" == --google-tailscale ]]; then
    "$ts" serve --bg --https=8443 http://127.0.0.1:8787
    "$ts" serve --bg --https=443 http://127.0.0.1:3000
  fi
  echo "After Zenith starts, open $app and select Mail → Connect Google."
  echo "Launch Zenith normally next time. Only repeat setup to change Google clients."
}
