import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSession } from "@/lib/roles";
import { storeTokens, redirectUri, GOOGLE_SCOPE } from "@/lib/google/auth";
import { audit } from "@/lib/audit";

function settingsRedirect(param: string) {
  return NextResponse.redirect(
    `${process.env.NEXT_PUBLIC_APP_URL}/settings?google=${param}`
  );
}

export async function GET(request: Request) {
  const session = await getSession();
  if (!session || session.role !== "admin") {
    return NextResponse.redirect(new URL("/", process.env.NEXT_PUBLIC_APP_URL!));
  }

  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");

  if (error) return settingsRedirect("denied");

  const cookieStore = await cookies();
  const expectedState = cookieStore.get("google_oauth_state")?.value;

  if (!code) return settingsRedirect("denied");
  if (!state || !expectedState || state !== expectedState) {
    return settingsRedirect("state_mismatch");
  }

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri(),
    }),
    cache: "no-store",
  });

  if (!res.ok) return settingsRedirect("exchange_failed");

  const tok = (await res.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scope?: string;
    id_token?: string;
  };

  // A refresh token is required for unattended re-saves. If Google didn't send
  // one (happens when the user previously consented and we failed to force
  // prompt=consent), stop and have them reconnect rather than storing a
  // connection that silently dies in an hour.
  if (!tok.refresh_token) {
    return settingsRedirect("no_refresh");
  }

  // Confirm the Drive scope was actually granted (user can uncheck on consent).
  if (tok.scope && !tok.scope.split(" ").includes(GOOGLE_SCOPE)) {
    return settingsRedirect("scope_missing");
  }

  // Pull the Google account email from the id_token payload if present (purely
  // informational, shown in Settings). No verification needed; it's display only.
  let googleEmail: string | null = null;
  if (tok.id_token) {
    try {
      const payload = JSON.parse(
        Buffer.from(tok.id_token.split(".")[1], "base64").toString("utf8")
      ) as { email?: string };
      googleEmail = payload.email ?? null;
    } catch {
      googleEmail = null;
    }
  }

  await storeTokens({
    googleEmail,
    accessToken: tok.access_token,
    refreshToken: tok.refresh_token,
    expiresIn: tok.expires_in,
    connectedBy: session.email,
  });
  await audit(session.email, "google.connect", { googleEmail });

  const out = settingsRedirect("connected");
  out.cookies.delete("google_oauth_state");
  return out;
}
