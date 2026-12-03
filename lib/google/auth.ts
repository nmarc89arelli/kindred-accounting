import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptToken, encryptToken } from "@/lib/google/crypto";

// Google OAuth for Drive. Mirrors lib/qbo/auth.ts: single-row connection,
// encrypted tokens, automatic access-token refresh, reconnect on invalid_grant.
//
// Scope: drive.file only. The app can see and write ONLY files and folders it
// creates itself, plus any file explicitly shared to it via the picker. The
// Kindred Finance parent is reached by its folder ID (GOOGLE_FINANCE_FOLDER_ID),
// which the connecting admin must have access to; the Year/Month subfolders and
// the report files are all created by the app, so drive.file covers them.

export const GOOGLE_SCOPE = "https://www.googleapis.com/auth/drive.file";

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";

export function redirectUri(): string {
  return `${process.env.NEXT_PUBLIC_APP_URL}/api/google/callback`;
}

export function buildAuthUrl(state: string): string {
  const url = new URL(AUTH_ENDPOINT);
  url.searchParams.set("client_id", process.env.GOOGLE_CLIENT_ID!);
  url.searchParams.set("redirect_uri", redirectUri());
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_SCOPE);
  url.searchParams.set("state", state);
  // offline + consent so we reliably get a refresh token, even on reconnect.
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  return url.toString();
}

// --- Connection state ------------------------------------------------------

export type GoogleStatus =
  | { connected: false }
  | {
      connected: true;
      email: string;
      connectedBy: string;
      connectedAt: string;
    };

type ConnectionRow = {
  id: number;
  google_email: string | null;
  access_token_enc: string;
  refresh_token_enc: string;
  access_expires_at: string;
  scope: string;
  connected_by: string;
  connected_at: string;
};

async function getConnection(): Promise<ConnectionRow | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("google_connection")
    .select("*")
    .eq("id", 1)
    .maybeSingle();
  return (data as ConnectionRow) ?? null;
}

export async function googleStatus(): Promise<GoogleStatus> {
  const row = await getConnection();
  if (!row) return { connected: false };
  return {
    connected: true,
    email: row.google_email ?? "unknown",
    connectedBy: row.connected_by,
    connectedAt: row.connected_at,
  };
}

export async function storeTokens(args: {
  googleEmail: string | null;
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  connectedBy: string;
}): Promise<void> {
  const admin = createAdminClient();
  const now = Date.now();
  const { error } = await admin.from("google_connection").upsert({
    id: 1,
    google_email: args.googleEmail,
    access_token_enc: encryptToken(args.accessToken),
    refresh_token_enc: encryptToken(args.refreshToken),
    access_expires_at: new Date(now + args.expiresIn * 1000).toISOString(),
    scope: GOOGLE_SCOPE,
    connected_by: args.connectedBy,
    connected_at: new Date(now).toISOString(),
    updated_at: new Date(now).toISOString(),
  });
  if (error) throw new Error(`Failed to store Google tokens: ${error.message}`);
}

export async function deleteConnection(): Promise<void> {
  const admin = createAdminClient();
  await admin.from("google_connection").delete().eq("id", 1);
}

export class GoogleDisconnectedError extends Error {
  constructor(msg = "Google Drive is not connected. Reconnect in Settings.") {
    super(msg);
    this.name = "GoogleDisconnectedError";
  }
}

function basicRefreshBody(refreshToken: string): URLSearchParams {
  return new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    client_secret: process.env.GOOGLE_CLIENT_SECRET!,
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
}

// Returns a valid access token, refreshing when near expiry. Google refresh
// tokens do not expire on a fixed clock (unless the app is in "testing"
// publishing status or the grant is revoked), so there is no refresh-expiry
// column; a revoked/invalid grant surfaces as 400 invalid_grant and forces
// reconnection.
export async function getAccessToken(): Promise<string> {
  const row = await getConnection();
  if (!row) throw new GoogleDisconnectedError();

  const expiresAt = new Date(row.access_expires_at).getTime();
  if (Date.now() < expiresAt - 60_000) {
    return decryptToken(row.access_token_enc);
  }

  let res: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    res = await fetch(TOKEN_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: basicRefreshBody(decryptToken(row.refresh_token_enc)),
      cache: "no-store",
    });
    if (res.status < 500) break;
    await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
  }

  if (!res || !res.ok) {
    if (res && (res.status === 400 || res.status === 401)) {
      await deleteConnection();
      throw new GoogleDisconnectedError();
    }
    throw new Error(`Google token refresh failed (${res?.status ?? "network"})`);
  }

  const tok = (await res.json()) as {
    access_token: string;
    expires_in: number;
    refresh_token?: string; // Google usually omits this on refresh
  };

  // Persist the new access token (and a rotated refresh token if Google sent one).
  const admin = createAdminClient();
  const now = Date.now();
  await admin
    .from("google_connection")
    .update({
      access_token_enc: encryptToken(tok.access_token),
      access_expires_at: new Date(now + tok.expires_in * 1000).toISOString(),
      ...(tok.refresh_token
        ? { refresh_token_enc: encryptToken(tok.refresh_token) }
        : {}),
      updated_at: new Date(now).toISOString(),
    })
    .eq("id", 1);

  return tok.access_token;
}

export async function revokeAndDisconnect(): Promise<void> {
  const row = await getConnection();
  if (!row) return;
  try {
    await fetch(REVOKE_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: decryptToken(row.refresh_token_enc) }),
      cache: "no-store",
    });
  } finally {
    await deleteConnection();
  }
}
