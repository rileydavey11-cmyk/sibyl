# Zenith remote Droid on Cloudflare Free

This optional Worker connects the personal Zenith gateway to [Factory Execute](https://docs.factory.com/droid-exec/execute-api). Your Mac still serves the interface, runs the gateway and schedules, and stores your history. Keep it running for now. Local Droid and OpenRouter still work as before. GitHub deploys changes to this Worker only.

## Check Factory first

Factory Free supports ChatGPT sign-in. Remote execution, computer costs and the billing source for a particular remote model need separate verification. Factory limits [reading session messages](https://docs.factory.com/api-reference/sessions) to selected organisations. If your account lacks access, keep local Droid. Avoid paying for an upgrade until Factory confirms that it covers your intended usage.

Use a dedicated Factory Environment with an active build, or a dedicated cloud computer. Use no connected repositories, private files, connectors or credentials on that target. The remote agent can use tools on its computer. Text instructions alone cannot enforce the tool restrictions of the local CLI. Anyone who can use Droid on your Zenith server can spend allowance. Keep this installation private.

## Deploy the relay

1. Sign in at [Cloudflare](https://dash.cloudflare.com/). Under Workers & Pages choose Create application and import an existing GitHub repository as a Worker.
2. Grant access only to `rileydavey11-cmyk/sibyl`. Name the Worker `zenith-droid`. Leave the build command empty, set the deploy command to `npx wrangler@4 deploy` and turn off preview builds.
3. Under **Advanced settings**, set **Path** to `/deploy/zenith-droid` and the build variable `SKIP_DEPENDENCY_INSTALL` to `1`. This Worker has no package dependencies.
4. Choose `feature/personal-projects` as the production branch. If you cannot choose a branch during creation, click **Deploy** and then open **Settings → Builds → Production branch** to select it. Leave **Disable builds** off.
5. In **Deployments**, look for a new build labelled `feature/personal-projects`. An initial build from `main` can fail with “root directory not found” because that branch lacks the Worker folder. If changing the branch did not start a build, push a change to the selected branch. Retrying the old commit will still use a tree without the Worker.
6. Once the new build succeeds, open `https://zenith-droid.YOUR-SUBDOMAIN.workers.dev`. Look for `{"service":"Zenith Droid","version":1}`. This verifies the relay is online. Factory access is checked separately below. No custom domain, database or Cron Trigger is needed for this relay.

## Connect your Mac

1. In your local Zenith checkout on the same branch, pull the update with `git pull --ff-only`. Open **Connect Remote Droid.command**. Enter your own Worker URL. Keep Terminal open while you configure Cloudflare. The command copies a new private token to your clipboard on first setup.
2. In that Worker open **Settings → Variables and Secrets**. Use runtime settings, separate from build settings. Paste the clipboard token first, before copying anything else.

| Type | Name | Value |
| --- | --- | --- |
| Secret | `ZENITH_DROID_TOKEN` | The generated token copied by the Mac command |
| Secret | `FACTORY_API_KEY` | A key from [Factory API keys](https://app.factory.ai/settings/api-keys) |
| Text | `FACTORY_ENVIRONMENT_ID` or `FACTORY_COMPUTER_ID` | Exactly one dedicated Factory target ID |
| Text | `DROID_MODELS` | Comma-separated exact Factory model IDs approved for this target. Start with one verified ID. |

3. Save and deploy. Press Return in Terminal. This checks permission to list sessions and read the configured target without sending a prompt. On failure, fix the settings and press Return again. No settings are saved to Zenith until you choose yes. Never send keys or tokens in chat, screenshots or GitHub.
4. If you accept possible Factory charges, choose yes and restart **Start Zenith.command**. The setup saves the URL and token in the local ignored `.env` and sets `SIBYL_DROID=remote`. Select **Droid remote** and an explicit model in Ask Me. Use a new chat with a harmless test, then check the response and the billing source in Factory before sending real conversations. Restart Zenith to refresh the list after editing `DROID_MODELS`.
5. To return to the Mac CLI, run **Connect Droid.command** and restart Zenith. Re-select a local model. To retire the relay, revoke its key in Factory and delete the Worker.

## Data and limits

Zenith sends the supplied text history and instructions through the Worker to a fresh Factory session per request. Factory can retain those sessions. The Worker has no database, does not log prompts and returns only the last matching assistant text. It never submits an automatic retry or changes to another provider. On timeout or cancellation local polling stops. Factory may still be running the original turn, so check it before resending.

The relay caps polling at 22 attempts, with a 120 second deadline and at most 45 outgoing requests. Cloudflare Free CPU limits can still affect large histories or transcripts. The local test suite mocks Factory and does not test live entitlements, billing or production limits.
