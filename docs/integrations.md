# Integrations (native connectors)

Zenith's Mail and Accounts screens offer one personal Google connection. See the [Mac and iPhone setup guide](personal-workspace.md). Other connector sections below document the upstream backend and are not offered in the new Mail connection flow.

- [How it works](#how-it-works)
- [Google Workspace](#google-workspace)
- [Microsoft 365](#microsoft-365)
- [Slack](#slack) (agents in Slack and Teams: [slack-and-teams.md](slack-and-teams.md))
- [HubSpot (Enterprise)](#hubspot-enterprise)
- [Salesforce (Enterprise)](#salesforce-enterprise)
- [Scopes per action group](#scopes-per-action-group)
- [Security](#security)
- [Configuration reference](#configuration-reference)
- [API](#api)

## How it works

The owner imports the Google Web application credentials on the server. **Connect Google** starts personal consent. The gateway handles the code exchange and stores credentials encrypted in its vault. Mail and Calendar only read the signed-in person's connected accounts. Gmail sends and draft saves require a user action. The assistant's separate write approval flow stays in place.

Refresh failures can require reconnecting through Accounts. The gateway uses an explicit HTTPS address for remote Google callbacks. Only Mac testing can use the localhost callback.

## Google Workspace

Zenith uses a personal Google connection for Gmail and Calendar. See [Connect Google on your iPhone](personal-workspace.md#connect-google-on-your-iphone) for the one-time server setup, exact callback and Mac testing instructions. Only Gmail reading, Gmail compose and Calendar reading are requested. The web app has no Google client-secret form. Existing Google Drive, Docs and Sheets action definitions are inactive.

## Microsoft 365

Outlook mail and calendar, OneDrive and SharePoint files, Excel and Teams
(Microsoft Graph).

1. Open the [Microsoft Entra admin center](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade)
   → **App registrations → New registration**.
2. Name: *Sibyl*. **Supported account types**:
   - *Accounts in any organizational directory (Multitenant)* — the default;
     people from other Microsoft 365 organizations (customers, partners) can
     connect too. Leave Sibyl's **Tenant** setting at `common` (or
     `organizations` to exclude personal Microsoft accounts).
   - *Single tenant* — only your organization. Set Sibyl's **Tenant** setting
     to your tenant ID or domain (`contoso.onmicrosoft.com`).
3. **Redirect URI**: platform **Web**, value: the redirect URI shown in Sibyl.
   Register.
4. **Certificates & secrets → New client secret**. Copy the secret's **Value**
   (it is shown once). Note its expiry: renew it in Entra and paste the new
   value in Sibyl before it expires.
5. **API permissions → Add a permission → Microsoft Graph → Delegated
   permissions**: add `User.Read`, `offline_access`, `openid`, `email`,
   `profile` and the permissions of the action groups you will use (table
   below). In tenants that restrict user consent, click **Grant admin consent**.
   For a multi-tenant app, each customer tenant's admin may need to consent
   once (the first person to connect from that tenant is prompted).
6. In Sibyl: Integrations → Microsoft 365 → Setup guide → paste the
   **Application (client) ID** and the secret **Value** → set the tenant →
   Save.

Microsoft has no endpoint to revoke a single grant: removing a connection
deletes its tokens in Sibyl; people can also remove the app at
<https://myapps.microsoft.com>.

## Slack

Channels, threads, posting, reactions and search, plus agents that answer
@mentions in channels and notifications by direct message. Install it with
your organization's own Slack app; the full manifest, scopes and events are in
[slack-and-teams.md](slack-and-teams.md#1-create-the-slack-app).

1. Open [Your Apps](https://api.slack.com/apps) → **Create New App → From a
   manifest**, pick your Slack workspace and paste the manifest.
2. Replace the two example URLs with the **Redirect URI** and the **Events
   Request URL** shown in Sibyl (both must be public HTTPS addresses: set
   `SIBYL_PUBLIC_GATEWAY_URL`).
3. **Basic Information → App Credentials**: paste the **Client ID**, **Client
   Secret** and **Signing Secret** in Sibyl (Integrations → Slack → Setup
   guide) → Save.
4. **Continue to Slack** and install the app for the whole workspace.

Removing the connection revokes the bot token (`auth.revoke`).

## HubSpot (Enterprise)

Needs a licence with `connector_hubspot` (see [LICENSING.md](../LICENSING.md)).
Without it the card shows **Enterprise** and no HubSpot tools exist.

Actions: search, get, create and update **contacts, companies and deals**,
add **notes** (attached to contacts, companies and deals), and **associate**
records.

Two ways to connect:

- **Private app token (simplest).** In HubSpot: *Settings → Integrations →
  Private apps → Create a private app*, scopes
  `crm.objects.contacts.read/write`, `crm.objects.companies.read/write`,
  `crm.objects.deals.read/write`. Copy the access token and choose *Use a
  token* in Sibyl. The token is checked against HubSpot, then stored
  encrypted.
- **OAuth.** In a HubSpot developer account create an app, add Sibyl's redirect
  URI and the scopes above (plus `oauth`), then paste its client ID and secret
  in Sibyl's setup guide. Removing a connection deletes the refresh token at
  HubSpot.

## Salesforce (Enterprise)

Needs a licence with `connector_salesforce`.

Actions: **SOQL query** (read-only, `SELECT` only, follows pagination), **get,
create and update records** of any object, and **log activity** (a completed
call or a to-do, as a Task linked to a contact/lead and/or a record).

1. In Salesforce **Setup → App Manager → New Connected App** (or *New External
   Client App*).
2. **Enable OAuth Settings**. Callback URL: the redirect URI shown in Sibyl.
3. Scopes: *Manage user data via APIs (api)*, *Perform requests at any time
   (refresh_token, offline_access)*, *Access unique user identifiers (openid)*.
   Tick **Require Proof Key for Code Exchange (PKCE)**.
4. Save, then *Manage Consumer Details*: copy the **Consumer Key** and
   **Consumer Secret** into Sibyl (client ID / client secret).
5. **Login host**: `login.salesforce.com` (production), `test.salesforce.com`
   (sandboxes) or your My Domain (`acme.my.salesforce.com`).

The API calls go to the instance URL Salesforce returns at sign-in; Sibyl only
accepts Salesforce hosts (`*.salesforce.com`, `*.force.com`, …) there.

## Scopes per action group

The personal Google connection uses Gmail's profile endpoint to identify the mailbox. It requests no additional profile scopes.

### Google Workspace

| Action group | Tools | Scope (`https://www.googleapis.com/auth/…`) | Default |
|---|---|---|---|
| Gmail: search and read | `google_gmail_search`, `google_gmail_read_message`, `google_gmail_read_thread` | `gmail.readonly` | on |
| Gmail: drafts | `google_gmail_create_draft` | `gmail.compose` | on |
| Gmail: send | `google_gmail_send` (high risk) | `gmail.compose` | on |
| Calendar: read | `google_calendar_list_events`, `google_calendar_find_free_time` | `calendar.readonly` | on |

### Microsoft 365 (Microsoft Graph, delegated)

| Action group | Tools | Permissions | Default |
|---|---|---|---|
| Outlook: search and read | `microsoft_outlook_search`, `microsoft_outlook_read_message` | `Mail.Read` | on |
| Outlook: drafts | `microsoft_outlook_create_draft` | `Mail.ReadWrite` | on |
| Outlook: send | `microsoft_outlook_send` (high risk) | `Mail.Send` | off |
| Calendar: read | `microsoft_outlook_list_events`, `microsoft_outlook_find_free_time` | `Calendars.Read` | on |
| Calendar: create and update | `microsoft_outlook_create_event`, `microsoft_outlook_update_event` | `Calendars.ReadWrite` | on |
| OneDrive & SharePoint: search and read | `microsoft_onedrive_search`, `microsoft_onedrive_read_file`, `microsoft_excel_read_range` | `Files.Read.All`, `Sites.Read.All` | on |
| Excel: update | `microsoft_excel_update_range` | `Files.ReadWrite` | off |
| Teams: list teams and channels | `microsoft_teams_list_teams`, `microsoft_teams_list_channels` | `Team.ReadBasic.All`, `Channel.ReadBasic.All` | on |
| Teams: post messages | `microsoft_teams_post_message` (high risk), `microsoft_teams_reply_to_message` | `ChannelMessage.Send` | off |
| Teams: read channel messages | `microsoft_teams_read_channel`, `microsoft_teams_read_thread` (and agents answering in Teams) | `ChannelMessage.Read.All` (admin consent) | off |
| Teams: chats | `microsoft_teams_list_chats`, `microsoft_teams_post_chat_message` (high risk) | `Chat.ReadWrite` | off |

### Slack (bot token; search uses the person's user token)

| Action group | Tools | Scopes | Default |
|---|---|---|---|
| Channels: list and read | `slack_list_channels`, `slack_read_channel`, `slack_read_thread` | `channels:read`, `groups:read`, `channels:history`, `groups:history`, `users:read` | on |
| Post and reply | `slack_post_message` (high risk), `slack_reply_in_thread` | `chat:write` | on |
| Reactions | `slack_add_reaction` | `reactions:write` | on |
| Agents in channels | (agents answer @mentions; see slack-and-teams.md) | `app_mentions:read`, `chat:write`, `chat:write.customize`, `channels:history`, `groups:history` | on |
| Notifications by direct message | (Slack notifications) | `users:read`, `users:read.email`, `im:write`, `chat:write` | on |
| Search messages (as you) | `slack_search_messages` | user scope `search:read` | off |

### HubSpot (Enterprise)

| Action group | Tools | Scopes |
|---|---|---|
| CRM: search and read | `hubspot_search`, `hubspot_get` | `crm.objects.{contacts,companies,deals}.read` |
| CRM: create, update, notes | `hubspot_create`, `hubspot_update`, `hubspot_add_note`, `hubspot_associate` | `crm.objects.{contacts,companies,deals}.write` |

### Salesforce (Enterprise)

| Action group | Tools | Scopes |
|---|---|---|
| Query and read | `salesforce_query`, `salesforce_get_record` | `api` |
| Create, update, log activity | `salesforce_create_record`, `salesforce_update_record`, `salesforce_log_activity` | `api` |

If you turn on a group whose scopes the connection was not granted, the
connection lists it under *Reconnect to approve*; its tools stay off until you
reconnect.

## Security

- **OAuth 2.0 authorization code + PKCE** (S256) with your organization's own
  app. The `state` parameter is 256 random bits, single use, valid ten
  minutes, and bound to the signed-in person **and** their browser session:
  a callback link carrying someone else's code is refused.
- **Tokens never leave the gateway.** Access and refresh tokens (and API keys)
  are encrypted with AES-256-GCM using the secrets vault's master key
  (`SIBYL_SECRET_KEY` / `data/secret.key`), stored apart from named secrets so
  neither the Secrets panel nor the `api_request` tool can reach them. They are
  never sent to the browser, the WebSocket, logs or the model; any echo in an
  API response is redacted before the model reads it.
- **Credentials only go to the vendor's own hosts.** The one HTTP client adds
  them only for the connector's API hosts (and Salesforce instance URLs on
  Salesforce domains); redirects are not followed.
- **Client secrets** are vault secrets bound to the vendor's token host.
- **Refresh** happens automatically shortly before expiry and once after a
  `401`; transient failures back off exponentially; a revoked grant marks the
  connection *Reconnect*.
- **Calls are logged** (connector, tool, connection id, status, duration) —
  never inputs, outputs or credentials. Connectors make no model calls of their
  own and are not metered.
- **Approvals.** Write actions need the person's approval in the chat (and
  `tools.write`); sending, posting and sharing are flagged as high risk.

## Configuration reference

| Variable | What it does |
|---|---|
| `SIBYL_PUBLIC_GATEWAY_URL` | Public base URL of the gateway (`https://sibyl.example.com`), used for the OAuth redirect URI. |
| `SIBYL_GOOGLE_CLIENT_ID`, `SIBYL_GOOGLE_CLIENT_SECRET` | Optional server credentials. Credentials imported into the vault take precedence. |
| `SIBYL_MICROSOFT_CLIENT_ID`, `SIBYL_MICROSOFT_CLIENT_SECRET`, `SIBYL_MICROSOFT_TENANT` | Microsoft app credentials and tenant (`common` by default). |
| `SIBYL_SLACK_CLIENT_ID`, `SIBYL_SLACK_CLIENT_SECRET`, `SIBYL_SLACK_SIGNING_SECRET` | Slack app credentials and signing secret from the environment (the vault, set in the UI, takes precedence). |
| `SIBYL_HUBSPOT_CLIENT_ID`, `SIBYL_HUBSPOT_CLIENT_SECRET` | HubSpot OAuth app (Enterprise). |
| `SIBYL_SALESFORCE_CLIENT_ID`, `SIBYL_SALESFORCE_CLIENT_SECRET`, `SIBYL_SALESFORCE_LOGINHOST` | Salesforce Connected App and login host (Enterprise). |
| `SIBYL_CONNECTORS=false` | Turn native connectors off. |

Connectors need the secrets vault's master key; without it the Integrations
screen explains that they are unavailable.

## API

All routes need sign-in and act in the workspace from `x-sibyl-workspace`.

| Route | Permission |
|---|---|
| `GET /api/connectors` | `integrations.use` |
| `POST /api/connectors/:id/connect` `{scope, groups?, credentials?}` | `integrations.connect_personal`; `scope: "workspace"` also `integrations.connect_shared` |
| `PATCH /api/connectors/connections/:id` `{groups}` | owner of a personal connection; `integrations.connect_shared` for shared |
| `POST /api/connectors/connections/:id/test`, `/reconnect` | as above |
| `DELETE /api/connectors/connections/:id` | as above (revokes at the vendor) |
| `PUT /api/connectors/apps/:id` `{clientId?, clientSecret?, settings?, allowedGroups?, secrets?}` | `org.settings` |
| `DELETE /api/connectors/apps/:id` | `org.settings` |
| `GET /api/connectors/oauth/callback` | the single-use `state` of the same person and session |

WebSocket: send `integrations.request`; the gateway answers with
`integrations.state` and pushes it again whenever a connection changes.
