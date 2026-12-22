# Zenith on Cloudflare Free

The existing `zenith-droid` Worker now serves Zenith at its root. It builds the same Next.js client used on the Mac and runs a separate SQLite-backed Durable Object per workspace. It can open from an iPhone with the laptop off. The optional Factory relay still has separate endpoints and credentials.

## Activate from your iPhone

1. Check **Workers & Pages → zenith-droid → Deployments** for a successful production build of `feature/personal-projects`. Keep the existing root directory `/deploy/zenith-droid` and deploy command `npx wrangler@4 deploy`. The custom build packages the app from the repository root. If you use build watch paths, include web, protocol and project source changes.
2. Under the Worker’s **Settings → Variables and Secrets**, create a **Secret** named `ZENITH_PASSWORD`. Use a unique, randomly generated password of 20–256 characters saved in your password manager. Only the workspace owner should have it. There is no public account registration.
3. For Factory, see **Factory Droid on iPhone** below. For OpenRouter chat, open **More → Settings → Connect OpenRouter** and approve access. Zenith uses the authorization code and S256 PKCE to obtain a key server-side. An existing `OPENROUTER_API_KEY` Worker secret remains available only in the original owner's workspace. Disconnect disables that fallback until the owner explicitly restores it. Other users always start with AI locked. No Factory subscription or key is needed.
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

## Additional mail accounts

In the workspace you already use, open **More → Settings → Mail & calendars**. Choose **Add another Gmail account** and approve the next address. Each account uses the same Google client. If the app is in Testing, list the extra address under **Google Auth Platform → Audience → Test users**. Use **Who can sign in** only for people who need their own separate workspace.

### Microsoft 365 work or school accounts

The app owner sets up one Microsoft client. Confirm your workplace allows Zenith to process work data. If registration or consent is restricted, ask IT for approval.

1. In [Microsoft Entra](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade), choose **App registrations → New registration**. Name it Zenith and select accounts in any organizational directory. For **Web**, register the exact callback for this deployment, `https://zenith-droid.rileydavey11.workers.dev/gateway/api/connect/microsoft`. For another installation use the URL shown in its Settings.
2. Under **API permissions → Add a permission → Microsoft Graph → Delegated permissions** select `User.Read` for mailbox identity, `Mail.ReadWrite` for reading mail and saving drafts, `Mail.Send` for sending, `Calendars.ReadBasic` for calendar events and `offline_access` for refresh. Zenith uses the signed-in user's mailbox. Shared mailboxes and personal Outlook.com sign-ins are outside this flow.
3. In **Certificates & secrets**, create a client secret. Save the Application (client) ID as `MICROSOFT_CLIENT_ID` and the new secret **Value** as `MICROSOFT_CLIENT_SECRET` in the production Worker's runtime secrets. Deploy the changes. Keep the secret out of source control and chat. Replace it before expiry.
4. In Zenith Settings choose **Connect Microsoft 365**, sign in and approve. Repeat using **Add another Outlook account** for each additional work login. Linking a mailbox grants no workspace sign-in rights.

## Factory Droid on iPhone

### Factory computer for each workspace

This setup runs entirely through the hosted Worker. No Mac, relay token or extra Worker secrets are required. Each invited user connects their own Factory account. Factory limits [reading session messages](https://docs.factory.com/api-reference/sessions) to selected organisations. A Pro subscription alone does not guarantee access.

1. In [Factory](https://app.factory.ai), open **Settings → Droid Computers**. Create a clean, dedicated [cloud computer](https://docs.factory.com/droid-computers/overview). Skip repositories, connectors, private files and secrets. Wait until active. Droid can use tools on the computer even when instructed to reply only with text.
2. Create a [Factory API key](https://app.factory.ai/settings/api-keys) with access to list computers, execute Droid and read sessions and messages. Paste it only into **Zenith → More → Settings → Factory Droid → Use a Factory computer**. Choose **Find cloud computers**, then select the dedicated computer.
3. **Link computer** checks access, saves the encrypted key for this workspace and leaves OpenRouter selected. A paused computer can stay paused. Linking sends no Droid prompt. For a matching test from an older installation, Zenith also checks the saved transcript. **Replies unverified** means Zenith has yet to see a matching answer. Until then only a deliberate Ask Me chat can use Droid. Background activities cannot test it.
4. Use the Ask Me model selector to change models or return to OpenRouter. Every remote request starts a fresh Factory session. Factory can retain prompts, conversation context and replies. Stopping a request in Zenith stops waiting for a reply. The remote session may still run.
5. Under **Models by activity**, choose Ask Me, agent chats, AI edits, project organisation, AI focus, single-message sorting and Sort all independently. Save the choices. Mail defaults to OpenRouter Free. Confirm before allowing Droid to receive mail excerpts and sorting rules. Mail may contain malicious instructions, so use an isolated computer.
6. **Disconnect Droid** clears the saved credential, model choices and hour estimate. Revoke the key in Factory to invalidate it there. Linking again resets model choices and clears a pending receipt.

### Recovering a missing answer

When a Factory request is accepted but a reply read fails, Zenith holds further Droid requests for up to 24 hours. Use **Check saved reply** to read the same synced turn. This does not send a new prompt or contact the computer directly. A recovered chat answer appears in Settings. Late edits and classifications are never applied from Settings. A successful access check alone cannot verify inference or message permissions. If Factory rejects message access, the workspace must reconnect after permission is restored.

### Estimated computer hours

The Ask Me bar and Settings estimate awake time for a 35-hour monthly budget. Set the UTC renewal day to match the plan. Zenith samples the selected computer about once a minute while running. Time waiting for simultaneous replies is divided between activities. Time awake between them appears separately. Long gaps in status reporting are excluded. The estimate can miss prior usage, activity outside Zenith and changes between checks. After the final reply, Zenith schedules a read-only inventory check after three seconds. It sends no activity heartbeat. A running computer can still consume hours between requests. [Factory manages auto-pause](https://docs.factory.com/droid-computers/overview) and provides no documented pause command for this computer. Check Factory for the actual bill.

The meter shows warnings at 75%, 90%, 95% and 100% and projects the cycle total after a day. Optional fallback routes new requests to OpenRouter Free at the estimated limit. It defaults to off. At that threshold, Zenith will not fall back from OpenRouter to Droid. This setting cannot stop a remote computer or enforce a billing cap.

### Model choices and AI usage

In **Models by activity**, tap an activity to choose its primary and optional fallback. **Auto · Factory Router** sends Factory's `auto` model ID without a fixed reasoning effort. It is available on Factory computers. **Follow Ask Me** follows your chat choice. The existing dynamic mail option uses Luna when Droid is selected. Fixed choices stay put when you switch chat models.

Fallbacks start off. Choosing one allows that provider to receive the same context and incur usage, including for manual mail focus and each Sort all batch. A clear pre-execution model refusal, capacity limit or rate limit permits one different fallback. Accepted requests, ambiguous failures, timeouts and authentication errors never trigger another attempt. A fallback that matches the effective primary is skipped. A missing Droid reply keeps the existing spending hold.

**Factory limits** reads [Factory’s billing limits](https://docs.factory.com/api-reference/organization) for the connected account. The Standard and Droid Core pools each have 5-hour, weekly (7-day) and monthly (30-day) windows. Reset times use the device time zone. Opening Settings or tapping Refresh fetches limits without starting a session. While visible, Settings refreshes the values each minute and at window resets. An unavailable reading does not reset the counters or disconnect Droid.

**AI usage** shows the current UTC month or the last 30 UTC calendar days including today. Factory credits are the reported totals for synced sessions started in that interval across the connected account. The read-only sessions query excludes public child sessions and deduplicates IDs. Older sessions, hidden totals and incomplete scans can leave gaps. Factory limits and this session history measure different things. Zenith records only daily workspace counts by activity and requested model from v24 onwards, including accepted Droid requests even if their replies arrive late. Auto is counted under the router. OpenRouter and Cloud Run count successful replies. The ledger retains 31 days of activity and contains no message content.

### Google Cloud Run for the owner

This option keeps the web app on Cloudflare. Google runs the pinned Linux Droid CLI on demand. The connector does not call the Factory Computers, Sessions or Execute APIs. Factory still provides inference and applies account usage limits. Cloud Run, outbound traffic and Artifact Registry storage can cost money. Billing must be active on the Google project. The installer does not link a billing account.

1. Sign in to the original owner workspace. Select **More → Settings → Factory Droid → Alternative · Google Cloud Run → Set up Cloud Run**. The Worker derives the project number from its existing Google OAuth client ID. Only the owner sees setup to prevent guests spending the owner's Google compute allowance.
2. **Copy setup command** and open **Google Cloud Shell**. Run the command once. Check the project and type **y** if you accept the setup. It checks the installer files against the Worker’s release digest before running. No Factory key or private Worker token is in the command. If billing is off the installer stops without deploying.
3. The installer enables Cloud Run, Artifact Registry and IAM, builds a Docker image in Cloud Shell, creates a dedicated runtime identity without project roles and deploys `zenith-inference` in `us-central1`. A public HTTPS endpoint with app authentication allows the Worker to connect. Only a verifier is in its environment. Requests require the random bearer token encrypted in the owner's Worker storage. Requests can incur costs even if rejected. Scaling starts at zero with a maximum setting of one instance and one concurrent request. These limits are not a spending cap.
4. Return to **Check Cloud Run**. After pairing, paste a [Factory API key](https://app.factory.ai/settings/api-keys) in Zenith and choose **Test & use Droid**. One short Luna request tests the actual account. Check **Factory → Settings → Usage** before enabling Mail. Successful tests replace the previous Droid connection and turn Droid mail processing off. OpenRouter is still available.
5. Every turn sends the key and input over HTTPS to your project. Each CLI process uses a new temporary directory, with cloud sync, telemetry and built-in skills disabled. Only TodoWrite is allowed. The service discards the directory and never returns raw diagnostics. Stop or disconnect may not cancel a turn already accepted. Factory may still meter it.
6. **Disconnect Droid** removes the saved Factory key. Revoke it in Factory if appropriate. To stop Google costs, remove the `zenith-inference` Cloud Run service, its Artifact Registry repository and the `zenith-runtime` service account when no longer needed. Do not remove the Google project used for mail and sign-in.

For releases that change the installer, refresh the digest in `cloud-run.ts` with `cat setup.sh Dockerfile server.mjs | sha256sum` in `deploy/zenith-run`. Run `node --test deploy/zenith-run/server.test.mjs` from the repository root.

## Scope and data

This deployment supports text chat through OpenRouter Free or Factory Droid, history, manual and AI project organisation, private text agents, weekly calendar events, Daily tasks, appearance and sign-out. Each provider requires a working connection. OpenRouter uses the free router. The optional Node relay has separate credentials.

On iPhone, use **More → Agents** to create or edit a private text agent. Choose Chat or select it in Ask Me. Instructions and up to 20 manually saved notes are included with messages to that agent. Select Zenith to return to regular chat. Zenith text agents have no direct tool access. Factory runs on a computer with its own tools. **More → Settings → Check connection** rechecks OpenRouter without sending a chat prompt.

Cloud storage starts empty and separate. Nothing imports, syncs or deletes the Mac database. Keep the same Worker, binding, Durable Object class and owner identifier when updating. Back up important data before changing storage. Chat context is limited to recent turns, and an individual saved chat is capped at 1.5 MB. Chat and project organisation send text to the selected provider. Do not enable if that is unsuitable.

A workspace can link up to ten Google and Microsoft 365 accounts in total. Existing Google connections are retained. Inbox, Sent and Drafts combine mail from connected accounts. Filter by address or use All accounts. Select From when composing. Replies use the receiving account. Outlook replies are sent as new messages with a reply subject. Each connected primary calendar is read-only alongside editable Zenith events. Folders and message previews filed in them are stored in Zenith. Sorting an email with AI asks before sharing sender, subject and up to 2,400 characters with the Mail provider. On OpenRouter, Zenith requests providers with data collection disabled and zero data retention. Manual filing works without AI. Disconnect removes only that account’s stored grant, priority history and filed previews. Folders and other accounts remain. Disconnecting any provider only unlinks it from Zenith. Revoke authorizations or keys on the provider’s site as needed. Credentials are encrypted in the Worker. Workspace separation is enforced by the service and is not end-to-end encryption against the operator.

The Worker does not yet run scheduled hobbies, meeting rooms, background agents, file generation, uploads or voice. The full Node installation remains available separately. Free tier resource limits still apply.

## Ask Me changes

In the regular Zenith chat, ask for one change at a time. Try “Add a dentist appointment tomorrow at 4 pm for 30 minutes”, “Set a deadline for the report next Friday at noon”, “Create a mail folder called Travel”, “Move the email about my flight confirmation to Travel” or “Move the email about my booking to Focused”. Zenith can also edit a named event, task or folder, complete a task and return a filed message to Inbox. Use a unique name, sender or subject. Priority corrections apply to the latest inbox page.

A direct single-message instruction such as “Can you move my most recent payslip into my receipts folder” goes straight to Zenith Mail. It searches connected Gmail and Microsoft inboxes by subject or explicit sender, including matches beyond the first page, and checks already filed messages in Zenith. “Latest” uses the received date. Ambiguous matches, missing folders, tied dates and failed mailbox searches leave mail unchanged. Only the email is filed. Attachment contents are never searched. Reply **Undo** as the next message in that chat within ten minutes to restore the previous folder. The direct command uses no model request. As with any chat, later AI conversations in that thread can include previous turns.

Gmail searches request at most two message headers at once per account. Zenith retries temporary failures and can renew a rejected token once. If a mailbox remains unavailable, the reply identifies it by provider and position in Settings without putting the address or raw error into chat. An incomplete search never files an older match from another account.

After a failed move, say **Try again** in the same chat within 24 hours to search your mail again. Only consecutive retries can refer back to that instruction. A new topic, a completed move or a review decision ends that sequence.

For other edits, check the proposal and tap **Approve** or **Decline**. Proposals expire after ten minutes and are replaced by the next successful chat turn. Times use the device time zone, with Pacific/Auckland as the fallback. Review the actual date, duration and time zone before approval. These changes stay inside Zenith. Ask Me cannot send or delete mail, update remote folders or write to external calendars. Matching happens on the Worker. The chat provider sees the request and chat context, so avoid typing sensitive details.

## Mail previews and sorting

After sign-in the app preloads 100 unfiled inbox previews across Focused and Other, even if you open Ask Me first. Each connected mailbox contributes its newest 20 messages or as many as it has. Zenith fills the remaining places with the most recent messages across accounts. If more than five mailboxes need over 100 places to meet their minimums, Zenith keeps those minimums. Saved older pages can also remain visible.

Startup reads small provider pages and uses local priority without spending an AI request. Opening Mail still applies opt-in AI focus. **Load older mail** continues beyond the initial window. These limits do not affect Sort all, Sent or Drafts.

Previously loaded pages appear on return to Mail while the inbox refreshes. Zenith also saves an encrypted preview snapshot in IndexedDB for reopening the app after the same sign-in is authenticated. A new login or a change to the linked mailboxes changes the key. Opened bodies, credentials and pagination tokens stay out of that snapshot. The Worker can provide first-page previews for 90 seconds and refreshes from the provider on each visit.

**Mail → Inbox → Sort all** scans Focused and Other, including older pages. Select an account to limit the run. The search filter only affects what is displayed. Leave Mail open or tap Stop to finish the current batch. Filing is private to Zenith. You can return a filed message to Inbox from its folder.

After confirmation, each batch with undecided messages shares folder names and criteria plus up to 160 sender characters, 300 subject characters and 280 preview characters per message with the Mail provider named at confirmation. A batch covers up to two provider pages (at most 30 messages). Zenith reports any mailbox it could not finish. If a quota or AI error stops a run, completed batches stay saved. Retry with Sort all. Zenith skips filed mail and reuses existing suggestions until folders change. An unmatched message stays in Inbox with a proposed folder name. Tap it to edit and save a new folder, then sort again to apply the new criteria.

## Focused and Other

Mail uses provider labels and per-mailbox sender history in your private workspace. Open a message and tap **Move to Focused** or **Move to Other** to teach Zenith. A saved correction takes precedence for that message. Repeated corrections, opening, filing and sending mail in Zenith influence later messages. Existing Zenith filings can seed learning. Zenith does not import your full mailbox history. The Worker keeps up to 500 signals per mailbox, with recent activity weighted more heavily and sender trends limited to 90 days.

Under **Mail → AI focus**, enable each mailbox separately if its mail is suitable for sharing with your enabled Mail providers. When you load Inbox, the Worker first returns local results. If the primary or fallback for AI focus targets a managed computer, use **Run AI focus** to explicitly request a batch. Opening or refreshing Mail cannot start a Droid session. OpenRouter-only focus still runs automatically. Each check may send up to 45 uncached items in a batch, with a six-batch limit per workspace per UTC day. Each item contains sender domain, subject up to 140 characters, provider priority and sender trends. Subjects can contain private information. AI focus excludes bodies, previews and attachments. OpenRouter requests specify zero data retention and disable data collection. If unavailable, local sorting continues. AI focus counts towards usage on the Mail provider. **Turn off AI** clears cached AI labels for that mailbox. **Reset learning** also clears local feedback and switches AI off.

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
6. Open `https://zenith-droid.YOUR-SUBDOMAIN.workers.dev/health` and check for Zenith version 17 or later. Factory access is checked separately.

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
5. To return to the Mac CLI, run **Connect Droid.command** and restart Zenith. Re-select a local model. To retire the relay, revoke its key in Factory and remove the relay secrets. Keep the Worker running for the hosted app.

## Data and limits

Zenith sends the supplied text history and instructions through the Worker to a fresh Factory session per request. Factory can retain those sessions. The relay does not write to the workspace database or log prompts. It returns only the last matching assistant text. It never submits an automatic retry or changes to another provider. On timeout or cancellation local polling stops. Factory may still be running the original turn, so check it before resending.

The relay caps polling at 22 attempts, with a 120 second deadline and at most 45 outgoing requests. Cloudflare Free CPU limits can still affect large histories or transcripts. The local test suite mocks Factory and does not test live entitlements, billing or production limits.
