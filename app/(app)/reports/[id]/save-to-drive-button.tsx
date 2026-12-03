"use client";

import { useState } from "react";

type SavedState = {
  webViewLink: string;
  folder: string;
};

export function SaveToDriveButton({
  reportId,
  initialSaved,
}: {
  reportId: string;
  initialSaved: SavedState | null;
}) {
  const [saved, setSaved] = useState<SavedState | null>(initialSaved);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reconnect, setReconnect] = useState(false);

  async function save() {
    setPending(true);
    setError(null);
    setReconnect(false);
    try {
      const res = await fetch(`/api/reports/${reportId}/save-to-drive`, {
        method: "POST",
      });
      const body = (await res.json()) as {
        ok?: boolean;
        webViewLink?: string;
        folder?: string;
        error?: string;
        reconnect?: boolean;
      };
      if (!res.ok || !body.ok) {
        setError(body.error ?? "Save failed.");
        setReconnect(Boolean(body.reconnect));
        return;
      }
      setSaved({ webViewLink: body.webViewLink!, folder: body.folder! });
    } catch {
      setError("Network error. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <span className="kdrive">
      <button className="btn" onClick={save} disabled={pending}>
        {pending ? "Saving to Drive…" : saved ? "Re-save to Drive" : "Save to Drive"}
      </button>
      {saved && (
        <span className="fine" style={{ marginLeft: 10 }}>
          Saved to {saved.folder} ·{" "}
          <a href={saved.webViewLink} target="_blank" rel="noopener noreferrer">
            Open sheet
          </a>
        </span>
      )}
      {error && (
        <span className="notice error" style={{ marginLeft: 10 }}>
          {error}
          {reconnect && (
            <>
              {" "}
              <a href="/settings">Reconnect Google in Settings</a>
            </>
          )}
        </span>
      )}
    </span>
  );
}
