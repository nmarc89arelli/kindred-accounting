"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { disconnectGoogle } from "./actions";

export function GoogleDisconnectButton() {
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  function go() {
    startTransition(async () => {
      await disconnectGoogle();
      setConfirming(false);
      router.refresh();
    });
  }

  if (confirming) {
    return (
      <span>
        <button className="btn" onClick={go} disabled={pending}>
          {pending ? "Disconnecting…" : "Disconnect Google?"}
        </button>{" "}
        <button className="btn ghost" onClick={() => setConfirming(false)} disabled={pending}>
          Cancel
        </button>
      </span>
    );
  }

  return (
    <button className="btn ghost" onClick={() => setConfirming(true)}>
      Disconnect
    </button>
  );
}
