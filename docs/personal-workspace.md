# Zenith personal workspace

## Connect mail and calendars

On the Mac running Zenith, open [Zenith](http://localhost:3000/mail) and select **Mail → Accounts**. You can also use **Settings → Integrations**.

1. Choose Google Workspace for Gmail or Microsoft 365 for Outlook.
2. If the app isn't configured, open **Setup guide**. Register the app with [Google](integrations.md#google-workspace) or [Microsoft](integrations.md#microsoft-365), copy the exact redirect URI shown in Zenith, then save the client ID and secret in the guide. For a personal Outlook.com address, choose a registration that supports personal Microsoft accounts and use the `common` tenant. Keep secrets out of chat and Git.
3. Connect with **Just me**. Enable mail reading and calendar reading as needed. Neither screen requires write access. Repeat for the second provider. Each supports one personal connection. Shared workspace accounts stay out of personal Mail and Calendar.
4. Return to Mail on your iPhone. Tap the refresh button if necessary.

### Other mail providers

For additional mailboxes supporting IMAP over TLS with app passwords, the self-hosted owner can add this line to the Mac's local `.env`, replace the placeholders and restart Zenith. Use the email address you sign in to Zenith with for `owner`. Use the mailbox login for `user`. Store each additional account as another object inside the array.

```dotenv
ZENITH_IMAP_ACCOUNTS='[{"owner":"owner@example.com","user":"mail@example.net","host":"imap.example.net","password":"APP_PASSWORD"}]'
```

The default port is 993. Optional fields are `port`, `sent` and `drafts` for providers with different ports or folder names. IMAP is read-only. The password stays on the server. Protect the file and never commit it. Providers requiring OAuth-only IMAP need a supported integration.

## Organise mail

Inbox, Sent and Drafts combine mail from connected accounts. Open **Folders** on iPhone or use the left sidebar on desktop. Mail loads 25 messages per account at a time. **Load older mail** extends the list. Filtering and counts apply to loaded messages. Focused uses provider labels, flags, priority and simple sender or subject rules. Check Other for missed priorities.

Create folders and describe what belongs in each. Swipe a message left or tap the sparkle to send its sender, subject, up to 2,400 characters of text and your folder names and descriptions to the selected AI model. If the model can't pick a folder, the message stays in Inbox. You can also open a message and use **Move to** without AI.

**Undo** reverses a move. Later, open a filed email and move it back to Inbox or to a different folder. Removing a folder clears its assignments. Zenith stores folder assignments and message metadata including previews in your personal workspace. It reads message text from the provider when needed. Browsing and filing here leave your external mailbox unchanged. Use the provider's mail app for sending, editing drafts and attachments.

## Calendar and Daily

Select a date and tap **+ Event**. Tap an event to change its time, title or notes, or to delete it. Overlaps are allowed. New events stay in Zenith. Linked Google and Outlook events open in their source calendar for editing when the provider supplies a link. Each provider returns up to 100 events per displayed period. Scheduled Zenith meetings also appear.

**Daily** shows today and tomorrow in your device's time zone. **Add task** saves a name, brief and hourly, daily, weekday or weekly schedule. Scheduled tasks use the existing workspace routine permissions and AI budget. Other workspace members with routine access can see them. Keep the Mac awake and the Zenith server running for scheduled updates. Pause or resume from Daily, or open **Manage schedules** for more controls.

## Library

Files and Photos show completed Zenith creations, including generated images, audio, video and presentations. Existing uploads and knowledge sources stay available to their original tools.
