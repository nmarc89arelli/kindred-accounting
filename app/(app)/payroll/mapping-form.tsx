"use client";

import { useState, useTransition } from "react";
import { savePayrollMapping } from "./actions";
import type { PayrollMapping } from "@/lib/payroll";

const FIELDS: { key: keyof PayrollMapping; label: string }[] = [
  { key: "wages", label: "Gross wages (expense)" },
  { key: "housing", label: "Clergy housing (expense)" },
  { key: "employerTaxes", label: "Employer payroll taxes (expense)" },
  { key: "retirement", label: "Employer retirement (expense)" },
  { key: "wagesPayable", label: "Net pay owed (liability)" },
  { key: "taxesPayable", label: "Taxes to remit (liability)" },
  { key: "retirementPayable", label: "Retirement to remit (liability)" },
];

export function MappingForm({ mapping }: { mapping: PayrollMapping }) {
  const [values, setValues] = useState(mapping);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  function save() {
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const r = await savePayrollMapping(values);
      if (r.error) setError(r.error);
      else setSaved(true);
    });
  }

  return (
    <div style={{ maxWidth: 560 }}>
      <p className="sub" style={{ fontSize: 12 }}>
        Fully qualified QuickBooks account names (Parent:Sub). The journal
        entry refuses to post if one of these can&apos;t be found.
      </p>
      {FIELDS.map((f) => (
        <label key={f.key} style={{ display: "block", marginBottom: 10 }}>
          <span className="fine" style={{ display: "block", marginBottom: 3 }}>
            {f.label}
          </span>
          <input
            type="text"
            value={values[f.key]}
            onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
            style={{ width: "100%" }}
          />
        </label>
      ))}
      {error && <p className="notice error">{error}</p>}
      {saved && <p className="notice">Saved.</p>}
      <button className="btn" onClick={save} disabled={pending}>
        {pending ? "Saving…" : "Save accounts"}
      </button>
    </div>
  );
}
