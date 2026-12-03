import { redirect } from "next/navigation";
import { getSession } from "@/lib/roles";
import { qboStatus, qboEnv } from "@/lib/qbo/auth";
import { googleStatus } from "@/lib/google/auth";
import { DisconnectButton } from "./disconnect-button";
import { GoogleDisconnectButton } from "./google-disconnect-button";

export const dynamic = "force-dynamic";

const QBO_MESSAGES: Record<string, { text: string; error: boolean }> = {
  connected: { text: "QuickBooks connected.", error: false },
  denied: { text: "QuickBooks connection was cancelled or denied.", error: true },
  state_mismatch: {
    text: "Security check failed (state mismatch). Start the connection again from this page.",
    error: true,
  },
  exchange_failed: {
    text: "QuickBooks did not accept the authorization. Try connecting again.",
    error: true,
  },
};

const GOOGLE_MESSAGES: Record<string, { text: string; error: boolean }> = {
  connected: { text: "Google Drive connected.", error: false },
  denied: { text: "Google connection was cancelled or denied.", error: true },
  state_mismatch: {
    text: "Security check failed (state mismatch). Start the connection again from this page.",
    error: true,
  },
  exchange_failed: {
    text: "Google did not accept the authorization. Try connecting again.",
    error: true,
  },
  no_refresh: {
    text: "Google did not return a refresh token. Disconnect, then connect again and approve all prompts.",
    error: true,
  },
  scope_missing: {
    text: "The Drive permission was not granted. Connect again and keep the Drive checkbox checked.",
    error: true,
  },
};

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ qbo?: string; google?: string }>;
}) {
  const session = await getSession();
  if (!session || session.role !== "admin") redirect("/");

  const { qbo, google } = await searchParams;
  const flash = qbo ? QBO_MESSAGES[qbo] : undefined;
  const googleFlash = google ? GOOGLE_MESSAGES[google] : undefined;
  const status = await qboStatus();
  const gStatus = await googleStatus();
  const env = qboEnv();
  const financeFolderSet = Boolean(process.env.GOOGLE_FINANCE_FOLDER_ID);

  return (
    <section className="panel">
      <h1>Settings</h1>
      <p className="sub">Connections and configuration. Admin only.</p>

      {flash && (
        <p className={flash.error ? "notice error" : "notice"} style={{ marginBottom: 16 }}>
          {flash.text}
        </p>
      )}

      <h2 className="rpt-h">
        QuickBooks{" "}
        {env === "sandbox" && <span className="pill warn">Sandbox</span>}
      </h2>
      {status.connected ? (
        <div className="notice">
          <span className="pill ok">Connected</span>{" "}
          Company {status.realmId} ({status.env}) · connected by{" "}
          {status.connectedBy} on{" "}
          {new Date(status.connectedAt).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
            timeZone: "America/New_York",
          })}
          <br />
          <span className="fine">
            Access renews automatically. Full session expires{" "}
            {new Date(status.refreshExpiresAt).toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
              timeZone: "America/New_York",
            })}{" "}
            unless used; any API activity extends it.
          </span>
          <div style={{ marginTop: 12 }}>
            <DisconnectButton />
          </div>
        </div>
      ) : (
        <div className="notice">
          <span className="pill off">Not connected</span> Connect the church
          QuickBooks company to enable Uncats, Reimbursements, and board
          numbers.
          <div style={{ marginTop: 12 }}>
            <a className="btn" href="/api/qbo/connect">
              Connect QuickBooks
            </a>
          </div>
        </div>
      )}

      {googleFlash && (
        <p
          className={googleFlash.error ? "notice error" : "notice"}
          style={{ marginTop: 24, marginBottom: 16 }}
        >
          {googleFlash.text}
        </p>
      )}

      <h2 className="rpt-h" style={{ marginTop: 28 }}>
        Google Drive
      </h2>
      {!financeFolderSet && (
        <p className="notice error" style={{ marginBottom: 12 }}>
          GOOGLE_FINANCE_FOLDER_ID is not set. Saving reports to Drive will fail
          until the Kindred Finance folder ID is configured in the environment.
        </p>
      )}
      {gStatus.connected ? (
        <div className="notice">
          <span className="pill ok">Connected</span> {gStatus.email} · connected
          by {gStatus.connectedBy} on{" "}
          {new Date(gStatus.connectedAt).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
            timeZone: "America/New_York",
          })}
          <br />
          <span className="fine">
            Used to save giving reports to Kindred Finance. Access renews
            automatically; the connection lasts until disconnected or revoked in
            your Google account.
          </span>
          <div style={{ marginTop: 12 }}>
            <GoogleDisconnectButton />
          </div>
        </div>
      ) : (
        <div className="notice">
          <span className="pill off">Not connected</span> Connect a Google
          account with access to the Kindred Finance folder to save giving
          reports as Google Sheets.
          <div style={{ marginTop: 12 }}>
            <a className="btn" href="/api/google/connect">
              Connect Google
            </a>
          </div>
        </div>
      )}
    </section>
  );
}
