"use client";

import { useState, useTransition } from "react";
import {
  parsePayroll,
  postPayroll,
  recordPayrollWithoutPosting,
  type PayrollPreview,
} from "./actions";
import { money } from "@/lib/reports-shared";

export function PayrollClient() {
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PayrollPreview | null>(null);
  const [posted, setPosted] = useState<string | null>(null);
  const [recorded, setRecorded] = useState<string | null>(null);
  const [existingRef, setExistingRef] = useState("");
  const [showRecord, setShowRecord] = useState(false);
  const [pending, startTransition] = useTransition();

  function onRecord() {
    if (!preview) return;
    setError(null);
    const payDate = preview.parse.payDate;
    startTransition(async () => {
      const r = await recordPayrollWithoutPosting(JSON.stringify(preview), existingRef);
      if (r.error) setError(r.error);
      else {
        setRecorded(payDate);
        setPreview(null);
        setExistingRef("");
        setShowRecord(false);
      }
    });
  }

  function onUpload(formData: FormData) {
    setError(null);
    setPosted(null);
    setRecorded(null);
    setShowRecord(false);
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
      {recorded !== null && (
        <p className="notice" style={{ marginTop: 10 }}>
          Pay date {recorded} saved to Posted runs. Nothing was sent to
          QuickBooks, and posting this pay date again is now blocked.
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

          <div className="formrow" style={{ alignItems: "center", gap: 10 }}>
            <button className="btn" onClick={onPost} disabled={pending || preview.alreadyPosted}>
              {pending && !showRecord ? "Posting…" : "Post to QuickBooks"}
            </button>
            {!preview.alreadyPosted && !showRecord && (
              <button
                className="btn ghost"
                type="button"
                onClick={() => setShowRecord(true)}
                disabled={pending}
              >
                Already in QuickBooks
              </button>
            )}
          </div>

          {showRecord && !preview.alreadyPosted && (
            <div style={{ marginTop: 14 }}>
              <p className="fine" style={{ marginBottom: 8 }}>
                Use this when the journal entry for this pay date was already
                entered in QuickBooks some other way. The run is saved to
                Posted runs and nothing is sent to QuickBooks.
              </p>
              <div className="formrow" style={{ alignItems: "center", gap: 10 }}>
                <input
                  type="text"
                  value={existingRef}
                  onChange={(e) => setExistingRef(e.target.value)}
                  placeholder="QuickBooks journal # (optional)"
                  aria-label="Existing QuickBooks journal number"
                  maxLength={40}
                />
                <button className="btn" type="button" onClick={onRecord} disabled={pending}>
                  {pending ? "Saving…" : "Record without posting"}
                </button>
                <button
                  className="btn ghost"
                  type="button"
                  onClick={() => setShowRecord(false)}
                  disabled={pending}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
