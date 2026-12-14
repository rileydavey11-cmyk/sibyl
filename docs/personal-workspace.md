# Zenith personal workspace

## Connect Google on your iPhone

Zenith runs on your Mac. Its private HTTPS address works while the Mac is awake, Zenith is running, and both devices are on your personal Tailscale network. Use your own network because other devices with access to these ports can reach the sign-in screen. Anyone with your Zenith credentials can use your connected mail.

### One-time Mac setup

1. Create a Zenith owner account if you haven't already. Install [Tailscale](https://tailscale.com/download) on your Mac and iPhone. Sign in to the same private network and enable MagicDNS and HTTPS certificates. Tailscale Serve uses your Mac's stable DNS name. Changing the machine or network name will require a new redirect URI.
2. Stop the running Zenith process with **Control+C**. In Terminal, run the commands below.

```bash
cd ~/sibyl
git pull --ff-only
./"Start Zenith.command" --setup-google
```

3. Keep Terminal open. It prints and copies your exact authorised redirect URI. The private website uses HTTPS on port 443. The gateway uses HTTPS and secure WebSockets on port 8443. The callback includes `:8443/api/connectors/oauth/callback` with no final slash.
4. In [Google Cloud](https://console.cloud.google.com/projectcreate), create a project for Zenith. Enable [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com) and [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com).
5. In [Google Auth Platform](https://console.cloud.google.com/auth/overview), set the app name and support email. Choose **External** for a personal Gmail account. Under **Audience**, add yourself as a test user. During external Testing, [Google expires refresh tokens after seven days](https://developers.google.com/identity/protocols/oauth2#expiration). For ongoing use, review the publishing and verification requirements before leaving Testing.
6. Under **Data Access**, use only `gmail.readonly`, `gmail.compose` and `calendar.readonly`. The compose permission includes sending. At [Clients](https://console.cloud.google.com/auth/clients), create a **Web application** OAuth client. Paste the copied URL under **Authorised redirect URIs**. Download the client JSON to Downloads, outside the repository.
7. Press Return in Terminal and select the downloaded JSON in the Mac file picker. The importer checks the registered URI and saves the client credentials to the encrypted backend vault. After import, remove the downloaded copy and protect your Zenith data directory and encryption key. Do not paste the JSON, client secret or any token into chat, GitHub or the Zenith web app.
8. Follow any Tailscale Serve enablement prompt. Open the HTTPS app address printed in Terminal in Safari, sign in to Zenith and tap **Mail → Connect Google**. Approve the requested permissions. Save the HTTPS page to your Home Screen. An old Wi-Fi shortcut still points to the previous address.

On future starts use **Start Zenith.command** normally. The setup enables private Tailscale Serve in the background. It never enables public Funnel. To stop sharing these two ports run `tailscale serve --https=443 off` and `tailscale serve --https=8443 off`. Stop Serve before running a different service on those local ports.

### Mac testing only

For a local test without Tailscale, use `./"Start Zenith.command" --google-local` and register `http://localhost:8787/api/connectors/oauth/callback`. Open [Zenith on the Mac](http://localhost:3000). This mode replaces the private URL settings. Run the iPhone setup again to switch back.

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

Select a date and tap **+ Event**. Tap an event to change its time, title or notes, or to delete it. Overlaps are allowed. New events stay in Zenith. Linked Google and Outlook events open in their source calendar for editing when the provider supplies a link. Each provider returns up to 100 events per displayed period. Scheduled Zenith meetings also appear.

**Daily** shows today and tomorrow in your device's time zone. **Add task** saves a name, brief and hourly, daily, weekday or weekly schedule. Scheduled tasks use the existing workspace routine permissions and AI budget. Other workspace members with routine access can see them. Keep the Mac awake and the Zenith server running for scheduled updates. Pause or resume from Daily, or open **Manage schedules** for more controls.

## Library

Files and Photos show completed Zenith creations, including generated images, audio, video and presentations. Existing uploads and knowledge sources stay available to their original tools.
