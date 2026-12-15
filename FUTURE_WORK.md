# Zenith future work

## Permanent hosting and sign-in

- [ ] Verify the [Cloudflare workspace](deploy/zenith-droid/README.md) on a physical iPhone with the Mac off. Check sign-in, reconnect, persistence and a GitHub update. Add owner-only export, backup and optional migration from the existing Mac database.
- [ ] Continue the Workers port with Google and Outlook, scheduled hobbies, meetings, agent execution, file storage, uploads, voice and additional verified model choices. Confirm resource limits and privacy before enabling each service.

- [ ] Validate [remote Droid](deploy/zenith-droid/README.md) on Factory Free with a disposable target. Check Execute, session message access, selected model and billing source separately. Keep the Mac CLI available until the ChatGPT allowance is confirmed. The Worker uses a separate personal gateway. Remote Droid remains locked on it.

- [ ] Keep the Mac for optional testing. Preserve the production HTTPS origin and persistent storage when upgrading. Confirm Calendar, Mail, chat and background jobs work while the Mac is off. Check how the server will access Droid before retiring the Mac.
- [ ] Set up [Google Personal mode](https://console.cloud.google.com/auth/overview/personal) for the owner's Gmail and Calendar. Register the server's exact OAuth callback, keep credentials in the backend vault and verify automatic refresh with the real account. Follow the [migration guide](docs/personal-workspace.md) to preserve the database and original encryption key. Test sign-in on the new iPhone Home Screen shortcut.
- [ ] Add Outlook sign-in and sending via Microsoft Graph to the same inbox. Add mail attachments and in-place draft editing.

## Model power and usage

- [ ] When models, benchmarks, free tiers or pricing change, refresh the [comparison snapshot](apps/web/lib/model-comparison.ts) and its date. Compare scores on the same benchmark and recheck which free model sets the power baseline of 100.
- [ ] Verify the [Droid rates](apps/gateway/src/droid.ts) and [OpenRouter pricing](apps/gateway/src/scout.ts) against live data. Recheck ChatGPT-linked rates, manual estimates and aliases. Keep Sol 6.2 at 1× usage until a replacement baseline is chosen. Update the comparison tests with any changes.

## Daily

- [ ] Test the Bands hobby with the owner's favourite bands and a live search provider. Verify New Zealand dates and links against the artist, venue or promoter. Check for duplicate announcements and cancelled shows before enabling notifications.
