"use client";

import { useState, useTransition } from "react";
import { parsePayroll, postPayroll, type PayrollPreview } from "./actions";
import { money } from "@/lib/reports-shared";

export function PayrollClient() {
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PayrollPreview | null>(null);
  const [posted, setPosted] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onUpload(formData: FormData) {
    setError(null);
    setPosted(null);
    setPreview(null);
    startTransition(async () => {
      const r = await parsePayroll(formData);
      if (r.error) setError(r.error);
      else setPreview(r.preview!);
    });
  }

  function onPost() {
    if (!preview) return;
    setError(null);
    startTransition(async () => {
      const r = await postPayroll(JSON.stringify(preview));
      if (r.error) setError(r.error);
      else {
        setPosted(r.journalId ?? "");
        setPreview(null);
      }
    });
  }

  return (
    <div>
      <form action={onUpload} className="formrow" style={{ alignItems: "center" }}>
        <input type="file" name="pdf" accept="application/pdf" aria-label="Payroll details PDF" required />
        <button className="btn" type="submit" disabled={pending}>
          {pending && !preview ? "Reading…" : "Read payroll PDF"}
        </button>
      </form>

      {error && <p className="notice error" style={{ marginTop: 10 }}>{error}</p>}
      {posted !== null && (
        <p className="notice" style={{ marginTop: 10 }}>
          Journal entry #{posted} posted to QuickBooks. The payroll drafts in
          the bank feed will show up in Uncats; categorize them to the payroll
          liability accounts and they&apos;ll net to zero.
        </p>
      )}

      {preview && (
        <div style={{ marginTop: 16 }}>
          <h2 className="rpt-h">Pay date {preview.parse.payDate}</h2>
          {preview.alreadyPosted && (
            <p className="notice error">
              A journal entry for this pay date was already posted from here.
              Posting again is blocked.
            </p>
          )}
          <div className="tscroll" style={{ marginBottom: 14 }}>
            <table>
              <thead>
                <tr>
                  <th>Employee</th>
                  <th style={{ textAlign: "right" }}>Regular</th>
                  <th style={{ textAlign: "right" }}>Housing</th>
                  <th style={{ textAlign: "right" }}>Withheld</th>
                  <th style={{ textAlign: "right" }}>Net pay</th>
                  <th style={{ textAlign: "right" }}>Employer taxes</th>
                  <th style={{ textAlign: "right" }}>Employer retirement</th>
                </tr>
              </thead>
              <tbody>
                {preview.parse.checks.map((c) => (
                  <tr key={c.name}>
                    <td>{c.name}</td>
                    <td style={{ textAlign: "right" }}>{money(c.regular)}</td>
                    <td style={{ textAlign: "right" }}>{money(c.housing)}</td>
                    <td style={{ textAlign: "right" }}>
                      {money(c.employeeTaxes + c.deductions)}
                    </td>
                    <td style={{ textAlign: "right" }}>{money(c.netPay)}</td>
                    <td style={{ textAlign: "right" }}>{money(c.employerTaxes)}</td>
                    <td style={{ textAlign: "right" }}>{money(c.employerContributions)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2 className="rpt-h">Journal entry</h2>
          <div className="tscroll" style={{ marginBottom: 14 }}>
            <table style={{ minWidth: 520 }}>
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Side</th>
                  <th style={{ textAlign: "right" }}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {preview.lines.map((l) => (
                  <tr key={`${l.account}-${l.type}`}>
                    <td>
                      {l.account}
                      <br />
                      <span className="fine">{l.description}</span>
                    </td>
                    <td>{l.type}</td>
                    <td style={{ textAlign: "right" }}>{money(l.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <button className="btn" onClick={onPost} disabled={pending || preview.alreadyPosted}>
            {pending ? "Posting…" : "Post to QuickBooks"}
          </button>
        </div>
      )}
    </div>
  );
}
