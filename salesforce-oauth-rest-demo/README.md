# Salesforce OAuth + REST API Demo

This is a minimal Node.js demo for a Salesforce External Client App using OAuth and the Salesforce REST API.

It includes two examples:

1. `server.js` — browser-based OAuth Web Server Flow. You log in to Salesforce, authorize the app, and then call REST API endpoints.
2. `client-credentials.js` — optional server-to-server Client Credentials Flow. This only works if your External Client App is configured for Client Credentials Flow with a Run As user.

No npm packages are required. It uses Node.js built-in `http` and `fetch` APIs.

## 1. Salesforce setup

In Salesforce Setup, open your External Client App and check the OAuth settings.

For the browser demo:

- Add this callback URL exactly:

```text
http://localhost:3000/oauth/callback
```

- Enable the OAuth Web Server / Authorization Code flow.
- Keep `Require Secret for Web Server Flow` enabled if you want to use the provided secret-based demo.
- Add OAuth scopes:
  - `api`
  - `refresh_token` / `offline_access` if you want refresh tokens.
- Make sure the user testing the app has access to the External Client App, usually through the app's policy, profile, or permission set assignment.

For the optional no-browser script:

- Enable Client Credentials Flow.
- Assign a Run As user for the app.
- Make sure that Run As user has API access and object permissions for anything you query.

## 2. Local setup

Requires Node.js 18 or newer.

```bash
cd salesforce-oauth-rest-demo
cp .env.example .env
```

Edit `.env`:

```env
SF_LOGIN_URL=https://login.salesforce.com
SF_CLIENT_ID=your_consumer_key
SF_CLIENT_SECRET=your_consumer_secret
SF_REDIRECT_URI=http://localhost:3000/oauth/callback
SF_SCOPES=api refresh_token
SF_API_VERSION=v60.0
PORT=3000
SESSION_SECRET=change-this
```

Use `https://test.salesforce.com` for sandbox, or use your Salesforce My Domain URL.

## 3. Run the browser OAuth demo

```bash
npm start
```

Open:

```text
http://localhost:3000
```

Click **Login with Salesforce**.

After login, test:

```text
GET  /api/me
GET  /api/accounts
POST /api/accounts
```

The important pattern is:

```js
await fetch(`${instance_url}/services/data/v60.0/query?q=${encodeURIComponent(soql)}`, {
  headers: {
    Authorization: `Bearer ${access_token}`
  }
});
```

## 4. Run the optional client credentials demo

Only run this if you configured Client Credentials Flow in Salesforce.

```bash
npm run client-credentials
```

This gets an access token using only the consumer key and secret, then runs:

```sql
SELECT Id, Name, CreatedDate FROM Account ORDER BY CreatedDate DESC LIMIT 5
```

## Common issues

### `redirect_uri_mismatch`

Your `.env` value for `SF_REDIRECT_URI` must exactly match the callback URL in Salesforce.

### `invalid_client_id` or `invalid_client`

Check that `SF_CLIENT_ID` is the Consumer Key and `SF_CLIENT_SECRET` is the Consumer Secret.

### `invalid_grant`

The authorization code may have expired, was already used, or the login URL is wrong. Try logging in again and confirm whether you should use production, sandbox, or My Domain.

### `insufficient_scope`

Add the `api` OAuth scope to the External Client App.

### REST API returns permission errors

OAuth only authenticates the app/user. Salesforce object permissions, field permissions, sharing, profiles, permission sets, and license limits still apply.

## Security notes

- Never commit `.env`.
- Do not put the Consumer Secret in browser-side JavaScript.
- The memory session store in `server.js` is only for local demo use.
- In production, use HTTPS, a real session store, stricter cookie settings, logging controls, and proper secret storage.
