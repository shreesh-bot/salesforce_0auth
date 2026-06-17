import http from "node:http";
import fs from "node:fs";
import crypto from "node:crypto";
import { URL, URLSearchParams } from "node:url";

loadDotEnv();

const config = {
  port: Number(process.env.PORT || 3000),
  loginUrl: trimTrailingSlash(process.env.SF_LOGIN_URL || "https://login.salesforce.com"),
  clientId: requiredEnv("SF_CLIENT_ID"),
  clientSecret: requiredEnv("SF_CLIENT_SECRET"),
  redirectUri: requiredEnv("SF_REDIRECT_URI"),
  scopes: process.env.SF_SCOPES || "api refresh_token",
  apiVersion: process.env.SF_API_VERSION || "v60.0",
  sessionSecret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex")
};

// Local demo-only memory session store. Do not use this in production.
const sessions = new Map();

const server = http.createServer(async (req, res) => {
  try {
    const session = getSession(req, res);
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);

    if (req.method === "GET" && requestUrl.pathname === "/") {
      return sendHtml(res, homePage(session));
    }

    if (req.method === "GET" && requestUrl.pathname === "/login") {
      const state = crypto.randomBytes(24).toString("hex");
      session.state = state;

      const authorizeUrl = new URL(`${config.loginUrl}/services/oauth2/authorize`);
      authorizeUrl.search = new URLSearchParams({
        response_type: "code",
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        scope: config.scopes,
        state
      }).toString();

      res.writeHead(302, { Location: authorizeUrl.toString() });
      return res.end();
    }

    if (req.method === "GET" && requestUrl.pathname === "/oauth/callback") {
      return handleOAuthCallback(req, res, requestUrl, session);
    }

    if (req.method === "GET" && requestUrl.pathname === "/api/me") {
      requireLogin(session);
      const identityUrl = session.salesforce.id;
      const response = await salesforceFetch(session, identityUrl, { absoluteUrl: true });
      return sendJson(res, response);
    }

    if (req.method === "GET" && requestUrl.pathname === "/api/accounts") {
      requireLogin(session);
      const soql = "SELECT Id, Name, Type, CreatedDate FROM Account ORDER BY CreatedDate DESC LIMIT 10";
      const response = await salesforceFetch(
        session,
        `/services/data/${config.apiVersion}/query?q=${encodeURIComponent(soql)}`
      );
      return sendJson(res, response);
    }

    if (req.method === "POST" && requestUrl.pathname === "/api/accounts") {
      requireLogin(session);
      const name = `OAuth Demo Account ${new Date().toISOString()}`;
      const response = await salesforceFetch(session, `/services/data/${config.apiVersion}/sobjects/Account`, {
        method: "POST",
        body: { Name: name }
      });
      return sendJson(res, { message: "Created demo Account", name, salesforceResponse: response });
    }

    if (req.method === "POST" && requestUrl.pathname === "/logout") {
      delete session.salesforce;
      delete session.state;
      res.writeHead(302, { Location: "/" });
      return res.end();
    }

    sendJson(res, { error: "Not found" }, 404);
  } catch (error) {
    console.error(error);
    sendJson(res, { error: error.message || "Unknown error" }, error.statusCode || 500);
  }
});

server.listen(config.port, () => {
  console.log(`Salesforce OAuth REST demo running at http://localhost:${config.port}`);
  console.log(`Callback URL must be configured in Salesforce as: ${config.redirectUri}`);
});

async function handleOAuthCallback(req, res, requestUrl, session) {
  const error = requestUrl.searchParams.get("error");
  const errorDescription = requestUrl.searchParams.get("error_description");
  if (error) {
    throw new AppError(`Salesforce OAuth error: ${error} ${errorDescription || ""}`, 400);
  }

  const code = requestUrl.searchParams.get("code");
  const state = requestUrl.searchParams.get("state");

  if (!code) throw new AppError("Missing OAuth authorization code.", 400);
  if (!state || state !== session.state) throw new AppError("Invalid OAuth state. Try logging in again.", 400);

  const token = await tokenRequest({
    grant_type: "authorization_code",
    code,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: config.redirectUri
  });

  session.salesforce = token;
  delete session.state;

  res.writeHead(302, { Location: "/" });
  res.end();
}

async function salesforceFetch(session, pathOrUrl, options = {}) {
  const token = session.salesforce;
  const url = options.absoluteUrl ? pathOrUrl : `${token.instance_url}${pathOrUrl}`;

  const fetchOptions = {
    method: options.method || "GET",
    headers: {
      Authorization: `${token.token_type || "Bearer"} ${token.access_token}`,
      Accept: "application/json"
    }
  };

  if (options.body) {
    fetchOptions.headers["Content-Type"] = "application/json";
    fetchOptions.body = JSON.stringify(options.body);
  }

  let response = await fetch(url, fetchOptions);

  // If the access token expired and we have a refresh token, refresh once and retry.
  if (response.status === 401 && token.refresh_token) {
    session.salesforce = await refreshAccessToken(token.refresh_token, token);
    fetchOptions.headers.Authorization = `${session.salesforce.token_type || "Bearer"} ${session.salesforce.access_token}`;
    response = await fetch(url, fetchOptions);
  }

  const text = await response.text();
  const data = text ? safeJsonParse(text) : {};

  if (!response.ok) {
    throw new AppError(`Salesforce REST API error: HTTP ${response.status}`, response.status, data);
  }

  return data;
}

async function refreshAccessToken(refreshToken, previousToken) {
  const token = await tokenRequest({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: config.clientId,
    client_secret: config.clientSecret
  });

  return {
    ...previousToken,
    ...token,
    refresh_token: token.refresh_token || previousToken.refresh_token,
    instance_url: token.instance_url || previousToken.instance_url,
    id: token.id || previousToken.id
  };
}

async function tokenRequest(params) {
  const response = await fetch(`${config.loginUrl}/services/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString()
  });

  const text = await response.text();
  const data = text ? safeJsonParse(text) : {};

  if (!response.ok) {
    throw new AppError(`Salesforce token request failed: HTTP ${response.status}`, response.status, data);
  }

  return data;
}

function getSession(req, res) {
  const cookies = parseCookies(req.headers.cookie || "");
  let sid = cookies.sid;

  if (!sid || !sessions.has(sid)) {
    sid = crypto.randomBytes(24).toString("hex");
    sessions.set(sid, { createdAt: Date.now() });
    res.setHeader("Set-Cookie", `sid=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=3600`);
  }

  return sessions.get(sid);
}

function parseCookies(cookieHeader) {
  const cookies = {};
  for (const part of cookieHeader.split(";")) {
    const [rawName, ...rest] = part.trim().split("=");
    if (!rawName) continue;
    cookies[rawName] = decodeURIComponent(rest.join("="));
  }
  return cookies;
}

function requireLogin(session) {
  if (!session.salesforce?.access_token || !session.salesforce?.instance_url) {
    throw new AppError("Not connected to Salesforce. Open /login first.", 401);
  }
}

function homePage(session) {
  const connected = Boolean(session.salesforce?.access_token);
  const tokenInfo = connected
    ? `<p><strong>Connected to:</strong> ${escapeHtml(session.salesforce.instance_url)}</p>
       <p><strong>Scopes:</strong> ${escapeHtml(session.salesforce.scope || "")}</p>`
    : `<p>Not connected yet.</p>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Salesforce OAuth REST Demo</title>
  <style>
    body { font-family: system-ui, -apple-system, Segoe UI, sans-serif; margin: 40px; line-height: 1.5; max-width: 900px; }
    a, button { display: inline-block; margin: 6px 6px 6px 0; padding: 10px 14px; border: 1px solid #999; border-radius: 8px; background: #fff; color: #111; text-decoration: none; cursor: pointer; font: inherit; }
    pre { background: #f6f8fa; border: 1px solid #ddd; padding: 16px; overflow: auto; border-radius: 8px; }
    .card { border: 1px solid #ddd; border-radius: 12px; padding: 18px; margin: 14px 0; }
  </style>
</head>
<body>
  <h1>Salesforce OAuth + REST API Demo</h1>
  <div class="card">
    ${tokenInfo}
    ${connected ? `<form action="/logout" method="post"><button>Logout</button></form>` : `<a href="/login">Login with Salesforce</a>`}
  </div>

  <div class="card">
    <h2>Try REST API calls</h2>
    <p>After logging in, open these endpoints:</p>
    <a href="/api/me">GET /api/me</a>
    <a href="/api/accounts">GET /api/accounts</a>
    <form action="/api/accounts" method="post" style="display:inline"><button>POST /api/accounts - create demo Account</button></form>
  </div>

  <div class="card">
    <h2>What this app does</h2>
    <pre>1. Redirects you to Salesforce /services/oauth2/authorize
2. Salesforce redirects back to /oauth/callback?code=...
3. App exchanges code for access_token at /services/oauth2/token
4. App calls Salesforce REST API with Authorization: Bearer access_token</pre>
  </div>
</body>
</html>`;
}

function sendHtml(res, html, statusCode = 200) {
  res.writeHead(statusCode, { "Content-Type": "text/html; charset=utf-8" });
  res.end(html);
}

function sendJson(res, data, statusCode = 200) {
  const payload = data instanceof AppError && data.details ? data.details : data;
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload, null, 2));
}

function loadDotEnv() {
  if (!fs.existsSync(".env")) return;
  const lines = fs.readFileSync(".env", "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index === -1) continue;
    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    value = value.replace(/^['"]|['"]$/g, "");
    if (!process.env[key]) process.env[key] = value;
  }
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value || value.includes("PASTE_")) {
    throw new Error(`Missing ${name}. Copy .env.example to .env and fill it in.`);
  }
  return value;
}

function trimTrailingSlash(value) {
  return value.replace(/\/+$/, "");
}

function safeJsonParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

class AppError extends Error {
  constructor(message, statusCode = 500, details = null) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
  }
}
