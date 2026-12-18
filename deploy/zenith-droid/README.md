# Zenith on Cloudflare Free

The existing `zenith-droid` Worker now serves Zenith at its root. It builds the same Next.js client used on the Mac and runs a separate SQLite-backed Durable Object per workspace. It can open from an iPhone with the laptop off. The optional Factory relay still has separate endpoints and credentials.

## Activate from your iPhone

1. Check **Workers & Pages → zenith-droid → Deployments** for a successful production build of `feature/personal-projects`. Keep the existing root directory `/deploy/zenith-droid` and deploy command `npx wrangler@4 deploy`. The custom build packages the app from the repository root. If you use build watch paths, include web, protocol and project source changes.
2. Under the Worker’s **Settings → Variables and Secrets**, create a **Secret** named `ZENITH_PASSWORD`. Use a unique, randomly generated password of 20–256 characters saved in your password manager. Only the workspace owner should have it. There is no public account registration.
3. For chat, open **More → Settings → Connect OpenRouter** and approve access. Zenith uses the authorization code and S256 PKCE to obtain a key server-side. An existing `OPENROUTER_API_KEY` Worker secret remains available only in the original owner's workspace. Disconnect disables that fallback until the owner explicitly restores it. Other users always start with AI locked. No Factory subscription or key is needed.
4. Open the Worker URL in Safari. Tap **Share → Add to Home Screen**, enable **Open as Web App**, and add Zenith. Open it from the new icon, then sign in with the workspace password. Use Settings to sign out. A session lasts up to 30 days. Change the password secret to invalidate previously signed cookies on the next connection.
5. Save a test task or event, fully close the app, then reopen it over mobile data. Confirm it persisted. Optionally verify OpenRouter Free with a short message.

## Google setup for the app owner

Use the existing password to open your original workspace. Keep it private. **Sign in with Google** opens a separate, invited workspace, even if the invited address also supplies your original mailbox.

1. In [Google Cloud](https://console.cloud.google.com/apis/dashboard), create or select a project. Enable the Gmail API and Google Calendar API. In Google Auth Platform set up Branding and the External audience. While testing, add the Google accounts that will try Mail and Calendar as test users.
2. Under **Data Access**, configure `openid` and email for invited sign-in. The separate Google connection requests `https://www.googleapis.com/auth/gmail.readonly`, `https://www.googleapis.com/auth/gmail.compose` and `https://www.googleapis.com/auth/calendar.events.readonly`. No Drive, Docs or Sheets permissions are needed.
3. Under **Clients**, create a Web application OAuth client. Register both exact authorized redirect URIs for this deployment. For a different domain, copy the URLs from the owner's Settings screen.

   - `https://zenith-droid.rileydavey11.workers.dev/gateway/api/connect/signin`
   - `https://zenith-droid.rileydavey11.workers.dev/gateway/api/connect/google`

4. In Cloudflare **Workers & Pages → zenith-droid → Settings → Variables and secrets → Production**, save `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` as runtime secrets and deploy. Keep all secrets out of Build variables, source control and chat. Before linking accounts you may set a separate random 32-byte `ZENITH_CONNECTIONS_KEY` secret. Otherwise the random owner password is the encryption root. Changing the encryption root requires reconnecting providers. Existing chats and events are independent of the root.
5. In Zenith, tap **Mail → Connect Google** and choose your account. Approving all three permissions opens your inbox. For partial access, Settings shows which permissions are missing. Gmail requires read access, sending and drafts also require compose access, and Calendar can connect independently. Reconnecting with fewer permissions leaves the previous connection in place. Settings retains a failed attempt’s status for that session for ten minutes. If the Home Screen app switches browsers, start and finish in Safari in the same workspace. Connections persist across devices for that workspace. Invited users never need developer credentials.
6. To invite someone, use **Settings → Who can sign in → Allow access** with their Gmail or Google Workspace address and share the app URL privately. Zenith does not send invitation emails. Sign-in is bound to the verified Google identity on first use. Removing access closes their sockets and blocks their sign-in without deleting the workspace. Inviting the same Google identity again restores their data.

While Google is in External Testing, Gmail and Calendar refresh tokens expire after seven days. See [Google token expiration](https://developers.google.com/identity/protocols/oauth2#expiration) and [restricted Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes) before expanding beyond personal testing. Public distribution requires a separate privacy and verification review.

## Scope and data

This deployment supports text chat through `openrouter/free`, history, manual and AI project organisation, private text agents, weekly calendar events, Daily tasks, appearance and sign-out. The server always requests the free router. An unavailable or unverified key locks chat. Droid is locked on this deployment. The optional relay below is for the Node gateway.

On iPhone, use **More → Agents** to create or edit a private text agent. Choose Chat or select it in Ask Me. Instructions and up to 20 manually saved notes are included with messages to that agent. Select Zenith to return to regular chat. Agents cannot run tools or take actions. **More → Settings → Check connection** rechecks the key without sending a chat prompt.

Cloud storage starts empty and separate. Nothing imports, syncs or deletes the Mac database. Keep the same Worker, binding, Durable Object class and owner identifier when updating. Back up important data before changing storage. Chat context is limited to recent turns, and an individual saved chat is capped at 1.5 MB. Chat and project organisation send text to OpenRouter. Do not enable if that is unsuitable.

One Gmail account per workspace can read Inbox, Sent and Drafts, reply, compose and save drafts. Google Calendar shows the primary calendar read-only alongside editable Zenith events. Folders and message previews filed in them are stored in Zenith. Sorting an email with AI asks before sharing sender, subject and up to 2,400 characters with OpenRouter Free. Zenith requests providers with data collection disabled and zero data retention. Manual filing works without AI. Disconnect Google removes local mail folders and the stored grant. Disconnecting any provider only unlinks it from Zenith. Revoke authorizations or keys on the provider’s site as needed. Credentials are encrypted in the Worker. Workspace separation is enforced by the service and is not end-to-end encryption against the operator.

The Worker does not yet run Outlook, scheduled hobbies, meeting rooms, background agents, file generation, uploads or voice. The full Node installation remains available separately. Free tier resource limits still apply.

## Optional remote Droid for the Node gateway

## Check Factory first

Factory Free supports ChatGPT sign-in. Remote execution, computer costs and the billing source for a particular remote model need separate verification. Factory limits [reading session messages](https://docs.factory.com/api-reference/sessions) to selected organisations. If your account lacks access, keep local Droid. Avoid paying for an upgrade until Factory confirms that it covers your intended usage.

Use a dedicated Factory Environment with an active build, or a dedicated cloud computer. Use no connected repositories, private files, connectors or credentials on that target. The remote agent can use tools on its computer. Text instructions alone cannot enforce the tool restrictions of the local CLI. Anyone who can use Droid on your Zenith server can spend allowance. Keep this installation private.

## Deploy the relay

1. Sign in at [Cloudflare](https://dash.cloudflare.com/). Under Workers & Pages choose Create application and import an existing GitHub repository as a Worker.
2. Grant access only to `rileydavey11-cmyk/sibyl`. Name the Worker `zenith-droid`. Leave the build command empty, set the deploy command to `npx wrangler@4 deploy` and turn off preview builds.
3. Under **Advanced settings**, set **Path** to `/deploy/zenith-droid` and the build variable `SKIP_DEPENDENCY_INSTALL` to `1`. This Worker has no package dependencies.
4. Choose `feature/personal-projects` as the production branch. If you cannot choose a branch during creation, click **Deploy** and then open **Settings → Builds → Production branch** to select it. Leave **Disable builds** off.
5. In **Deployments**, look for a new build labelled `feature/personal-projects`. An initial build from `main` can fail with “root directory not found” because that branch lacks the Worker folder. If changing the branch did not start a build, push a change to the selected branch. Retrying the old commit will still use a tree without the Worker.
6. Open `https://zenith-droid.YOUR-SUBDOMAIN.workers.dev/health` and check for Zenith version 7. Factory access is checked separately.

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

Zenith sends the supplied text history and instructions through the Worker to a fresh Factory session per request. Factory can retain those sessions. The relay does not write to the workspace database or log prompts. It returns only the last matching assistant text. It never submits an automatic retry or changes to another provider. On timeout or cancellation local polling stops. Factory may still be running the original turn, so check it before resending.

The relay caps polling at 22 attempts, with a 120 second deadline and at most 45 outgoing requests. Cloudflare Free CPU limits can still affect large histories or transcripts. The local test suite mocks Factory and does not test live entitlements, billing or production limits.
