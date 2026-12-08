"use client";

import { useState, useTransition } from "react";
import { generateMonthlyNumbers } from "./actions";

function defaultMonth(): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function MonthlyForm() {
  const [error, setError] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();

  function onSubmit(formData: FormData) {
    setError(null);
    setShareUrl(null);
    setDone(false);
    startTransition(async () => {
      const result = await generateMonthlyNumbers(formData);
      if (result.error) setError(result.error);
      else {
        setDone(true);
        setShareUrl(result.shareUrl ?? null);
      }
    });
  }

  async function copy() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // URL stays visible below for manual copy.
    }
  }

  return (
    <>
      <form action={onSubmit} className="formrow" style={{ alignItems: "center" }}>
        <input
          type="month"
          name="month"
          defaultValue={defaultMonth()}
          aria-label="Report month"
          style={{ flex: "0 0 auto", minWidth: 0 }}
          required
        />
        <button className="btn" type="submit" disabled={pending}>
          {pending ? "Generating…" : "Generate monthly numbers"}
        </button>
      </form>
      <p className="sub" style={{ fontSize: 12, margin: "8px 0 0" }}>
        Budget vs actual. Actuals pull from QuickBooks; KIND is 10% of the
        prior month&apos;s giving before fees (3% levy, 7% outreach); the income
        row is the month&apos;s tithes, offerings and charity giving before fees.
        Both months&apos; giving reports must be uploaded first.
      </p>
      {error && (
        <p className="notice error" style={{ marginTop: 10 }}>
          {error}
        </p>
      )}
      {done && (
        <div className="notice" style={{ marginTop: 10 }}>
          Monthly numbers generated.{" "}
          {shareUrl ? (
            <>
              Board link (shown once, copy it now):
              <br />
              <code style={{ fontSize: 11, wordBreak: "break-all" }}>{shareUrl}</code>{" "}
              <button className="btn ghost" type="button" onClick={copy}>
                {copied ? "Copied" : "Copy"}
              </button>
            </>
          ) : (
            "The existing board link still works."
          )}
        </div>
      )}
    </>
  );
}
