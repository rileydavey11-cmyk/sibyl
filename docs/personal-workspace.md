# Zenith personal workspace

## Connect Google on your iPhone

If the laptop is temporary, you can keep testing Zenith and connect Google once you have your permanent HTTPS address. Use **Google Personal mode** with your own Google Account. Only the account that created the Personal project can authorise it. [Personal mode](https://support.google.com/cloud/answer/15544987) avoids the seven-day expiry of External test grants. Google can still expire or revoke access.

Zenith sign-in and Gmail access are separate. Your Zenith login renews with regular use on the same site. Expect to sign in to Zenith again on a new domain. Gmail and Calendar share a backend connection that refreshes automatically.

### Set up the permanent server

1. Use a stable HTTPS address. Follow the [deployment guide](deployment.md) to proxy the app at `/` and the gateway at `/gateway/`. Keep the gateway data directory on persistent storage, including across container replacement. Configure your Zenith owner account before allowing public access.
2. Set `SIBYL_APP_URL` and `ALLOWED_ORIGINS` to your HTTPS site origin. Remove any Mac or Tailscale overrides for `SIBYL_PUBLIC_GATEWAY_URL`, `NEXT_PUBLIC_GATEWAY_HTTP_URL` and `NEXT_PUBLIC_GATEWAY_WS_URL`. Rebuild the web app. The standard proxy uses your site address followed by `/gateway/api/connectors/oauth/callback` as the Google redirect URI. For a separate gateway, set `SIBYL_PUBLIC_GATEWAY_URL` explicitly and append `/api/connectors/oauth/callback` to that address instead.
3. If you already connected on the Mac, see **Moving an existing connection** below. Otherwise open [Google Personal setup](https://console.cloud.google.com/auth/overview/personal) with your Gmail account. Select **Web application** and add the exact HTTPS redirect URI. Use a new Personal project if your current one is External or Internal. Google does not allow switching between these audience types.
4. Enable [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com) and [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com) in that project. Zenith requests `gmail.readonly`, `gmail.compose` and `calendar.readonly`. Compose covers both draft creation and sending.
5. Save the client ID and secret in the backend host's secret manager as `SIBYL_GOOGLE_CLIENT_ID` and `SIBYL_GOOGLE_CLIENT_SECRET`. Restart the gateway. Keep secrets out of the web build, GitHub and chat. The gateway encrypts the refresh token in its database.
6. Open the site in Safari, sign in to Zenith and select **Mail → Connect Google**. Approve with the same Google account. Save the new site to your Home Screen. An old shortcut will keep using the old address.

### Optional Mac test before migration

Stop the running app with **Control+C**. This mode runs the gateway on the Mac's loopback interface and disables access through the old Wi-Fi IP. Skip this step to keep using the current iPhone preview.

```bash
cd ~/sibyl
git pull --ff-only
./"Start Zenith.command" --setup-google
```

The setup copies `http://localhost:8787/api/connectors/oauth/callback` to the clipboard. Create the Personal web client as above using this test callback and enable the two APIs. Download the Web client JSON outside the repository. Press Return and select it in the Mac file picker. After successful import into the encrypted backend vault, remove the downloaded copy. Open [Zenith on the Mac](http://localhost:3000), choose **Mail → Connect Google** and approve. Start Zenith normally on future runs.

For optional private HTTPS testing on your iPhone, install [Tailscale](https://tailscale.com/download) on both devices, join the same private network and use `--google-tailscale` instead. Register the exact callback the command prints. The Mac must remain awake. This option enables Tailscale Serve on ports 443 and 8443 in the background. Stop sharing with `tailscale serve --https=443 off` and `tailscale serve --https=8443 off` before reusing those ports for other services.

### Moving an existing connection

1. Add the new HTTPS callback to the same Personal Web client under [Google Auth Platform → Clients](https://console.cloud.google.com/auth/clients). Keep the same client ID. If you choose a new client, reconnect Google on the server.
2. Stop both gateways and back up each before moving any data. Securely transfer the existing `SIBYL_DATA_DIR` to an empty persistent directory on the server. The default Mac location for this launcher is `apps/gateway/data`. Keep the entire SQLite database, uploads and original `secret.key`. If using `SIBYL_SECRET_KEY` instead of a key file, provide that same key through the server secret manager. Protect the backups and transfer the encryption key separately from the database. Never commit these files.
3. Start the new gateway against that data. The encrypted client credentials from the Mac vault take precedence over server environment variables. Sign in to the existing Zenith account on your new domain. Check Mail and Calendar. If Google requests fresh consent, use **Accounts → Reconnect Google**. Remove the old test redirect from Google once the move is confirmed.

### Compose and send

Tap **Compose**, enter recipients, subject and message, and choose **Send**. Review and confirm the recipients. **Save draft** stores the plain-text message in Gmail. **Reply** uses the Gmail thread. **Use as new** copies a draft's text into a separate message and leaves the original draft in place. Use Gmail directly for attachments or changes to an existing draft.

Zenith only connects personal Google accounts here. Microsoft Graph setup is deferred. Previously linked Outlook and configured IMAP mailboxes still feed the same inbox.

### Other mail providers

For additional mailboxes supporting IMAP over TLS with app passwords, the self-hosted owner can add this line to the Mac's local `.env`, replace the placeholders and restart Zenith. Use the email address you sign in to Zenith with for `owner`. Use the mailbox login for `user`. Store each additional account as another object inside the array.

```dotenv
ZENITH_IMAP_ACCOUNTS='[{"owner":"owner@example.com","user":"mail@example.net","host":"imap.example.net","password":"APP_PASSWORD"}]'
```

The default port is 993. Optional fields are `port`, `sent` and `drafts` for providers with different ports or folder names. IMAP is read-only. The password stays on the server. Protect the file and never commit it. Providers requiring OAuth-only IMAP need a supported integration.

## Organise mail

Inbox, Sent and Drafts combine mail from connected accounts. Open **Folders** on iPhone or use the left sidebar on desktop. Mail loads 25 messages per account at a time. **Load older mail** extends the list. Filtering and counts apply to loaded messages. Focused uses provider labels, flags, priority and simple sender or subject rules. Check Other for missed priorities.

Create folders and describe what belongs in each. Swipe a message left or tap the sparkle to send its sender, subject, up to 2,400 characters of text and your folder names and descriptions to the selected AI model. If the model can't pick a folder, the message stays in Inbox. You can also open a message and use **Move to** without AI.

**Undo** reverses a move. Later, open a filed email and move it back to Inbox or to a different folder. Removing a folder clears its assignments. Zenith stores folder assignments and message metadata including previews in your personal workspace. It reads message text from the provider when needed. Browsing and filing here leave your external mailbox unchanged. Use the provider's mail app for sending from other providers.

## Calendar and Daily

**Calendar** shows Monday through Sunday. Swipe left or right over the grid or use the arrows to change weeks. Tap the week range to jump to a date. Tap a day to see full event details below the grid. Tap a blank time slot or select a day and tap **+ Event**. Tap an event to change its time, title or notes, or to delete it. Overlaps are allowed. New events stay in Zenith. Linked Google and Outlook events open in their source calendar for editing when the provider supplies a link. Each provider returns up to 100 events per displayed period. Scheduled Zenith meetings also appear.

**Daily** shows today's and tomorrow's fixed events in your device's time zone. Use **Add task** for work you need to finish, like a report due at 9 pm. Deadlines are optional. Tasks are private to your account in this workspace. They use no AI and reserve no calendar time. Tap a task to edit it or tick it off. Untick a completed task to reopen it.

Each hobby has its own section. Use its settings button to change its name, AI notes and schedule. Changes preserve the time zone, previous results and pause state. Choose **Add hobby** next to **Add task** and enter a custom brief, or choose **Bands · NZ concerts** and enter your favourite artists. Pick an hourly, daily, weekday or weekly schedule. Concert checks need an AI provider with live search. Verify dates against the linked sources. Hobbies use the workspace AI budget and are visible to members with routine access. Keep the Mac awake and Zenith running for updates. Pause or resume from Daily, or open **Manage schedules** for more controls.

See [future work](../FUTURE_WORK.md) for hosting, Google sign-in, model ratings and concert check follow-ups.

## Library

Files and Photos show completed Zenith creations, including generated images, audio, video and presentations. Existing uploads and knowledge sources stay available to their original tools.
