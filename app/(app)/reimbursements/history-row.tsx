"use client";

import { useState, useTransition } from "react";
import type { Option } from "@/lib/qbo/uncats";
import type { Reimbursement } from "./row";
import { editReimbursement } from "./actions";

export function HistoryRow({
  row,
  accounts,
  classOptions,
  banks,
  canEdit,
}: {
  row: Reimbursement & { bank_account_name?: string | null; qbo_purchase_id?: string | null };
  accounts: Option[];
  classOptions: Option[];
  banks: Option[];
  canEdit: boolean;
}) {
  const byName = (opts: Option[], name?: string | null) =>
    (name && opts.find((o) => o.name === name)?.id) || "";

  const [current, setCurrent] = useState(row);
  const [editing, setEditing] = useState(false);
  const [accountId, setAccountId] = useState(byName(accounts, row.category_name));
  const [classId, setClassId] = useState(byName(classOptions, row.class_name));
  const [bankId, setBankId] = useState(byName(banks, row.bank_account_name) || banks[0]?.id || "");
  const [checkNo, setCheckNo] = useState(row.check_number ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  const editable =
    canEdit && current.status === "check_written" && !!current.qbo_purchase_id;

  function save() {
    setError(null);
    const account = accounts.find((a) => a.id === accountId);
    const bank = banks.find((b) => b.id === bankId);
    const cls = classOptions.find((c) => c.id === classId);
    if (!account) return setError("Pick a category.");
    if (!bank) return setError("Pick the bank account.");
    startTransition(async () => {
      const result = await editReimbursement({
        id: current.id,
        checkNumber: checkNo,
        bankAccountId: bank.id,
        bankAccountName: bank.name,
        categoryId: account.id,
        categoryName: account.name,
        classId: cls?.id,
        className: cls?.name,
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      setCurrent({
        ...current,
        check_number: checkNo.trim(),
        category_name: account.name,
        class_name: cls?.name ?? null,
        bank_account_name: bank.name,
      });
      setEditing(false);
      setSaved(true);
    });
  }

  const money = Number(current.amount).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });

  return (
    <tr style={editing ? undefined : { color: "var(--muted)" }}>
      <td>{fmt(current.submitted_at)}</td>
      <td style={{ maxWidth: 280 }}>
        <span className="desc">{current.name}</span>
        <br />
        <span className="fine">
          {current.description.slice(0, 80)}
          {!editing && current.category_name ? ` · ${current.category_name}` : ""}
          {!editing && current.class_name ? ` / ${current.class_name}` : ""}
          {!editing && current.bank_account_name ? ` · ${current.bank_account_name}` : ""}
        </span>
        {editing && (
          <div style={{ marginTop: 8 }}>
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              aria-label="Category"
              style={{ maxWidth: 240, marginBottom: 4, display: "block" }}
            >
              <option value="">Category…</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            {classOptions.length > 0 && (
              <select
                value={classId}
                onChange={(e) => setClassId(e.target.value)}
                aria-label="Class"
                style={{ maxWidth: 240, marginBottom: 4, display: "block" }}
              >
                <option value="">No class</option>
                {classOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
            <select
              value={bankId}
              onChange={(e) => setBankId(e.target.value)}
              aria-label="Bank account"
              style={{ maxWidth: 240, display: "block" }}
            >
              {banks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </td>
      <td style={{ textAlign: "right" }}>{money}</td>
      <td>
        {editing ? (
          <input
            type="text"
            inputMode="numeric"
            value={checkNo}
            onChange={(e) => setCheckNo(e.target.value)}
            aria-label="Check number"
            style={{ width: 80 }}
          />
        ) : (
          current.check_number ?? "—"
        )}
      </td>
      <td style={{ whiteSpace: "nowrap" }}>
        {current.status === "check_written" ? (
          <span className="pill ok">Check written</span>
        ) : (
          <span className="pill off">Voided</span>
        )}
        {editable && !editing && (
          <>
            {" "}
            <button className="btn ghost" onClick={() => { setSaved(false); setEditing(true); }}>
              Edit
            </button>
          </>
        )}
        {editing && (
          <>
            {" "}
            <button className="btn" onClick={save} disabled={pending}>
              {pending ? "Saving…" : "Save to QBO"}
            </button>{" "}
            <button className="btn ghost" onClick={() => setEditing(false)} disabled={pending}>
              Cancel
            </button>
          </>
        )}
        {saved && (
          <>
            <br />
            <span className="fine" style={{ color: "var(--ok)" }}>Updated in QBO</span>
          </>
        )}
        {error && (
          <>
            <br />
            <span className="fine" style={{ color: "var(--danger)" }}>
              {error}
            </span>
          </>
        )}
      </td>
    </tr>
  );
}

function fmt(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "America/New_York",
  });
}
