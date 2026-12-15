# Zenith remote Droid on Cloudflare Free

This optional Worker connects the personal Zenith gateway to [Factory Execute](https://docs.factory.com/droid-exec/execute-api). Your Mac still serves the interface, runs the gateway and schedules, and stores your history. Keep it running for now. Local Droid and OpenRouter still work as before. GitHub deploys changes to this Worker only.

## Check Factory first

Factory Free supports ChatGPT sign-in. Remote execution, computer costs and the billing source for a particular remote model need separate verification. Factory limits [reading session messages](https://docs.factory.com/api-reference/sessions) to selected organisations. If your account lacks access, keep local Droid. Avoid paying for an upgrade until Factory confirms that it covers your intended usage.

Use a dedicated Factory Environment with an active build, or a dedicated cloud computer. Use no connected repositories, private files, connectors or credentials on that target. The remote agent can use tools on its computer. Text instructions alone cannot enforce the tool restrictions of the local CLI. Anyone who can use Droid on your Zenith server can spend allowance. Keep this installation private.

## Deploy the relay

1. Sign in at [Cloudflare](https://dash.cloudflare.com/). Under Workers & Pages choose Create application and import an existing GitHub repository as a Worker.
2. Grant access only to `rileydavey11-cmyk/sibyl`. Pick `feature/personal-projects` as the production branch. Disable builds for other branches.
3. Set Worker name to `zenith-droid` and root directory to `deploy/zenith-droid`. Leave the build command empty. Use `npx wrangler@4 deploy` as the deploy command. If the dashboard tries to install the full monorepo, set the build variable `SKIP_DEPENDENCY_INSTALL` to `1`. There are no Worker package dependencies.
4. Deploy. Opening `https://zenith-droid.YOUR-SUBDOMAIN.workers.dev` should show the service name and version. This checks only that the Worker is online. No custom domain, database or Cron Trigger is needed for this relay.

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
