import fs from "node:fs";
import { URLSearchParams } from "node:url";

loadDotEnv();

const config = {
  loginUrl: trimTrailingSlash(process.env.SF_LOGIN_URL || "https://login.salesforce.com"),
  clientId: requiredEnv("SF_CLIENT_ID"),
  clientSecret: requiredEnv("SF_CLIENT_SECRET"),
  apiVersion: process.env.SF_API_VERSION || "v60.0"
};

// This script only works if your Salesforce External Client App has Client Credentials Flow enabled
// and the app is assigned a Run As user.
const token = await getClientCredentialsToken();
const accounts = await runSoql(token, "SELECT Id, Name, CreatedDate FROM Account ORDER BY CreatedDate DESC LIMIT 5");

console.log(JSON.stringify({ instance_url: token.instance_url, accounts }, null, 2));

async function getClientCredentialsToken() {
  const response = await fetch(`${config.loginUrl}/services/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: config.clientId,
      client_secret: config.clientSecret
    }).toString()
  });

  const data = await readJson(response);
  if (!response.ok) {
    throw new Error(`Client credentials token request failed: HTTP ${response.status}\n${JSON.stringify(data, null, 2)}`);
  }
  return data;
}

async function runSoql(token, soql) {
  const response = await fetch(
    `${token.instance_url}/services/data/${config.apiVersion}/query?q=${encodeURIComponent(soql)}`,
    {
      headers: {
        Authorization: `${token.token_type || "Bearer"} ${token.access_token}`,
        Accept: "application/json"
      }
    }
  );

  const data = await readJson(response);
  if (!response.ok) {
    throw new Error(`SOQL query failed: HTTP ${response.status}\n${JSON.stringify(data, null, 2)}`);
  }
  return data;
}

async function readJson(response) {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return { raw: text };
  }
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
