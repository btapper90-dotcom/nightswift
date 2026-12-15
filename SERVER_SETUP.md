# NightSwift server setup

Accounts, subscriptions, notifications, and invite records use SQLite on the server. Passwords are stored as salted scrypt hashes. Invite codes are not saved in browser storage. Run the website through this server so all pages and `/api` use the same origin.

## Requirements

- Node.js 22.13 or newer
- A persistent disk for the SQLite database
- A private admin key of at least 24 characters

## Start on Windows PowerShell

From this website folder, set a private key and start the site:

```powershell
$env:NIGHTSWIFT_ADMIN_TOKEN = 'replace-this-with-a-long-random-secret-value'
$env:NIGHTSWIFT_DATA_DIR = 'C:\NightSwiftData'
npm start
```

Keep the admin key private. To make the first owner invite, open a second PowerShell window, set the same admin key, then run:

```powershell
$env:NIGHTSWIFT_ADMIN_TOKEN = 'paste-the-same-long-secret-used-by-the-server'
$body = @{ count = 1; role = 'owner'; createdBy = 'Setup' } | ConvertTo-Json -Compress
$invite = Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/api/invites' -Headers @{ Authorization = "Bearer $env:NIGHTSWIFT_ADMIN_TOKEN" } -ContentType 'application/json' -Body $body
$invite.invites[0].code
```

Register with that code, sign in as the owner, then use **Admin → Invite Wave** to create normal, Admin, or Owner codes. Admin grants and sign-in use the server account store. Payment remains external: add your HTTPS checkout URLs in `payment-config.js`. After a customer pays, they submit an access request; an administrator verifies payment and grants the game and duration. The account receives a notification and is sent to Downloads on its next login.

Set `NIGHTSWIFT_MINECRAFT_LOADER` and `NIGHTSWIFT_CS2_LOADER` to the real loader package files on the server. Downloads stay locked unless the account has an active subscription for that game. Until those files are supplied, the download page reports that the package is not installed; it does not return a fake file.

For hosting, set `NIGHTSWIFT_ADMIN_TOKEN` as a secret environment variable and `NIGHTSWIFT_DATA_DIR` to a persistent folder mounted for the app. Serve the site and API from the same origin. If the host loses the SQLite file when restarting, accounts, subscriptions, notifications, and invite records will be lost.

The public registration page redeems an invite on the server; redemption is single-use even if two people submit the same code at nearly the same time.

## Community and chat

Run the site through `http://localhost:3000` from the same folder as `server.mjs`; opening an HTML file directly will not connect to the API. Stop any old `node server.mjs` window with Ctrl+C before starting the updated server, or the old process may keep returning “API route not found.”

General, Support, and Showcase topics, comments, search results, chat messages, and member counts are stored in the server database. Signed-in members may start topics and comment on approved topics. New member topics, comments, and edits are held for approval; owners/admins can review them under **Administration → Community approval**. An owner/admin can publish their own content immediately. The Admin API endpoints require either an owner/admin login session or the private server admin key.
