import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptToken, encryptToken } from "@/lib/qbo/crypto";

// --- Discovery -------------------------------------------------------------
// Endpoints come from Intuit's OAuth discovery document (cached 12h), never
// hardcoded, per Intuit's go-live requirements.

type Discovery = {
  authorization_endpoint: string;
  token_endpoint: string;
  revocation_endpoint: string;
};

let discoveryCache: { at: number; doc: Discovery } | null = null;

export function qboEnv(): "sandbox" | "production" {
  return process.env.INTUIT_ENVIRONMENT === "production" ? "production" : "sandbox";
}

export async function discovery(): Promise<Discovery> {
  if (discoveryCache && Date.now() - discoveryCache.at < 12 * 3600_000) {
    return discoveryCache.doc;
  }
  const url =
    qboEnv() === "production"
      ? "https://developer.api.intuit.com/.well-known/openid_configuration"
      : "https://developer.api.intuit.com/.well-known/openid_sandbox_configuration";
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`Intuit discovery failed: ${res.status}`);
  const doc = (await res.json()) as Discovery;
  discoveryCache = { at: Date.now(), doc };
  return doc;
}

export function apiBase(): string {
  return qboEnv() === "production"
    ? "https://quickbooks.api.intuit.com"
    : "https://sandbox-quickbooks.api.intuit.com";
}

function basicAuth(): string {
  return Buffer.from(
    `${process.env.INTUIT_CLIENT_ID}:${process.env.INTUIT_CLIENT_SECRET}`
  ).toString("base64");
}

// --- Connection state ------------------------------------------------------

export type QboStatus =
  | { connected: false }
  | {
      connected: true;
      env: string;
      realmId: string;
      connectedBy: string;
      connectedAt: string;
      refreshExpiresAt: string;
    };

type ConnectionRow = {
  id: number;
  env: string;
  realm_id: string;
  access_token_enc: string;
  refresh_token_enc: string;
  access_expires_at: string;
  refresh_expires_at: string;
  connected_by: string;
  connected_at: string;
  updated_at: string;
};

async function getConnection(): Promise<ConnectionRow | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("qbo_connection")
    .select("*")
    .eq("id", 1)
    .maybeSingle();
  return (data as ConnectionRow) ?? null;
}

export async function qboStatus(): Promise<QboStatus> {
  const row = await getConnection();
  if (!row) return { connected: false };
  return {
    connected: true,
    env: row.env,
    realmId: row.realm_id,
    connectedBy: row.connected_by,
    connectedAt: row.connected_at,
    refreshExpiresAt: row.refresh_expires_at,
  };
}

export async function storeTokens(args: {
  realmId: string;
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  refreshExpiresIn: number;
  connectedBy: string;
  connectedAt?: string; // keep the original connect date on refresh
}): Promise<void> {
  const admin = createAdminClient();
  const now = Date.now();
  const { error } = await admin.from("qbo_connection").upsert({
    id: 1,
    env: qboEnv(),
    realm_id: args.realmId,
    access_token_enc: encryptToken(args.accessToken),
    refresh_token_enc: encryptToken(args.refreshToken),
    access_expires_at: new Date(now + args.expiresIn * 1000).toISOString(),
    refresh_expires_at: new Date(now + args.refreshExpiresIn * 1000).toISOString(),
    connected_by: args.connectedBy,
    connected_at: args.connectedAt ?? new Date(now).toISOString(),
    updated_at: new Date(now).toISOString(),
  });
  if (error) throw new Error(`Failed to store QuickBooks tokens: ${error.message}`);
}

export async function deleteConnection(): Promise<void> {
  const admin = createAdminClient();
  await admin.from("qbo_connection").delete().eq("id", 1);
}

export class QboDisconnectedError extends Error {
  constructor(msg = "QuickBooks is not connected. Reconnect in Settings.") {
    super(msg);
    this.name = "QboDisconnectedError";
  }
}

// Refresh is single-flight. Intuit rotates the refresh token, so two requests
// refreshing with the same token can leave one of them holding a dead token.
// Inside one server instance, callers share one in-flight promise. Across
// instances, a compare-and-swap on updated_at picks one refresher and the
// rest wait for its result.
let refreshInFlight: Promise<{ accessToken: string; realmId: string }> | null = null;

function accessIsFresh(row: ConnectionRow): boolean {
  return Date.now() < new Date(row.access_expires_at).getTime() - 60_000;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function logAuthEvent(action: string, detail: Record<string, unknown>) {
  try {
    const admin = createAdminClient();
    await admin.from("audit_log").insert({ actor_email: "system", action, detail });
  } catch {
    // Logging must never mask the original failure.
  }
}

// Claims the refresh for this caller. Returns the claimed row, or null when
// another request got there first.
async function claimRefresh(row: ConnectionRow): Promise<ConnectionRow | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("qbo_connection")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", 1)
    .eq("updated_at", row.updated_at)
    .select("*")
    .maybeSingle();
  return (data as ConnectionRow) ?? null;
}

async function refreshWithIntuit(
  row: ConnectionRow
): Promise<{ accessToken: string; realmId: string }> {
  const doc = await discovery();
  let res: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    res = await fetch(doc.token_endpoint, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basicAuth()}`,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: decryptToken(row.refresh_token_enc),
      }),
      cache: "no-store",
    });
    if (res.status < 500) break; // retry only transient server errors
    await sleep(500 * (attempt + 1));
  }

  if (!res || !res.ok) {
    const body = res ? await res.text() : "";
    const intuitTid = res?.headers.get("intuit_tid") ?? null;
    let code = "";
    try {
      code = (JSON.parse(body) as { error?: string }).error ?? "";
    } catch {
      // non-JSON error body
    }

    if (code === "invalid_grant") {
      // If someone else rotated the token while we were asking, their result
      // is the good one. Only a dead token that is still the stored token
      // means the connection is really gone.
      const latest = await getConnection();
      if (latest && latest.refresh_token_enc !== row.refresh_token_enc) {
        if (accessIsFresh(latest)) {
          return {
            accessToken: decryptToken(latest.access_token_enc),
            realmId: latest.realm_id,
          };
        }
        throw new Error("QuickBooks token refresh collided with another request. Try again.");
      }
      await logAuthEvent("qbo.auto_disconnect", {
        reason: "invalid_grant",
        status: res!.status,
        intuit_tid: intuitTid,
        body: body.slice(0, 500),
      });
      await deleteConnection();
      throw new QboDisconnectedError();
    }

    // Anything else (bad client credentials, Intuit outage, network) is not
    // proof the connection is dead, so keep it.
    await logAuthEvent("qbo.refresh_failed", {
      status: res?.status ?? "network",
      error: code,
      intuit_tid: intuitTid,
      body: body.slice(0, 500),
    });
    throw new Error(`QuickBooks token refresh failed (${res?.status ?? "network"})`);
  }

  const tok = (await res.json()) as {
    access_token: string;
    refresh_token: string;
    expires_in: number;
    x_refresh_token_expires_in: number;
  };

  await storeTokens({
    realmId: row.realm_id,
    accessToken: tok.access_token,
    refreshToken: tok.refresh_token,
    expiresIn: tok.expires_in,
    refreshExpiresIn: tok.x_refresh_token_expires_in,
    connectedBy: row.connected_by,
    connectedAt: row.connected_at,
  });

  return { accessToken: tok.access_token, realmId: row.realm_id };
}

async function refreshSingleFlight(): Promise<{ accessToken: string; realmId: string }> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const row = await getConnection();
    if (!row) throw new QboDisconnectedError();
    if (accessIsFresh(row)) {
      return { accessToken: decryptToken(row.access_token_enc), realmId: row.realm_id };
    }
    if (Date.now() > new Date(row.refresh_expires_at).getTime()) {
      await logAuthEvent("qbo.auto_disconnect", { reason: "refresh_token_expired" });
      await deleteConnection();
      throw new QboDisconnectedError("QuickBooks session fully expired. Reconnect in Settings.");
    }

    // A claim newer than 10s means another instance is refreshing: wait.
    const claimAge = Date.now() - new Date(row.updated_at).getTime();
    if (claimAge >= 10_000) {
      const claimed = await claimRefresh(row);
      if (claimed) return refreshWithIntuit(claimed);
    }
    await sleep(300);
  }
  throw new Error("QuickBooks token refresh timed out. Try again.");
}

// Returns a valid access token + realm, refreshing when expired. The stored
// connection is removed only when Intuit confirms the refresh token is dead.
export async function getAccess(): Promise<{ accessToken: string; realmId: string }> {
  const row = await getConnection();
  if (!row) throw new QboDisconnectedError();
  if (accessIsFresh(row)) {
    return { accessToken: decryptToken(row.access_token_enc), realmId: row.realm_id };
  }

  if (!refreshInFlight) {
    refreshInFlight = refreshSingleFlight().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

export async function revokeAndDisconnect(): Promise<void> {
  const row = await getConnection();
  if (!row) return;
  try {
    const doc = await discovery();
    await fetch(doc.revocation_endpoint, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basicAuth()}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ token: decryptToken(row.refresh_token_enc) }),
      cache: "no-store",
    });
  } finally {
    await deleteConnection();
  }
}
