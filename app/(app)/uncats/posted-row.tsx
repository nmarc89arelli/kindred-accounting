"use client";

import { useState, useTransition } from "react";
import type { Option } from "@/lib/qbo/uncats";
import type { PostedUncat } from "@/lib/uncat-history";
import { Combobox } from "@/components/combobox";
import { editCategorization } from "./actions";
import {
  CategoryPicker,
  TRANSFER,
  bankChoices,
  fmtDate,
  resolveTarget,
  transferLabel,
} from "./category-picker";

export function PostedRow({
  post,
  accounts,
  classOptions,
  transferOptions,
}: {
  post: PostedUncat;
  accounts: Option[];
  classOptions: Option[];
  transferOptions: Option[];
}) {
  const bankOptions = bankChoices(transferOptions, post.bankAccount);
  const findId = (opts: Option[], id?: string, name?: string) =>
    (id && opts.find((o) => o.id === id)?.id) ||
    (name && opts.find((o) => o.name === name)?.id) ||
    "";

  const initialBank = post.isTransfer ? findId(bankOptions, post.accountId, post.accountName) : "";
  const initialAccount = post.isTransfer ? TRANSFER : findId(accounts, post.accountId, post.accountName);
  const initialClass = findId(classOptions, post.classId, post.className);

  const [current, setCurrent] = useState(post);
  const [editing, setEditing] = useState(false);
  const [accountId, setAccountId] = useState(initialAccount);
  const [bankId, setBankId] = useState(initialBank);
  const [classId, setClassId] = useState(initialClass);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [by, setBy] = useState({ email: post.postedBy, at: post.postedAt });
  const [pending, startTransition] = useTransition();

  const showClass = classOptions.length > 0;
  const money = (post.txnType === "Deposit" ? "+" : "") +
    post.amount.toLocaleString("en-US", { style: "currency", currency: "USD" });
  const label = current.isTransfer
    ? transferLabel(current.txnType, current.accountName)
    : current.accountName;

  const byName = by.email.split("@")[0];
  const byWhen = new Date(by.at).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "America/New_York",
  });

  function save() {
    setError(null);
    const target = resolveTarget(accountId, bankId, accounts, bankOptions);
    if (!target.account) {
      setError(target.error ?? "Pick a category first.");
      return;
    }
    const account = target.account;
    const cls = classOptions.find((c) => c.id === classId);
    startTransition(async () => {
      const result = await editCategorization({
        txnType: current.txnType,
        id: current.id,
        accountId: account.id,
        accountName: account.name,
        classId: cls?.id,
        className: cls?.name,
        payee: current.payee,
        amount: current.amount,
        date: current.date,
        bankAccount: current.bankAccount,
        isTransfer: target.isTransfer,
        lineIds: current.lineIds,
        prevAccountId: current.accountId,
        prevAccountName: current.accountName,
      });
      if (result.error) {
        setError(result.error);
        return;
      }
      if (result.by) setBy({ email: result.by, at: new Date().toISOString() });
      setCurrent({
        ...current,
        accountId: account.id,
        accountName: account.name,
        classId: cls?.id,
        className: cls?.name,
        isTransfer: target.isTransfer,
      });
      setEditing(false);
      setSaved(true);
    });
  }

  return (
    <tr>
      <td>{fmtDate(current.date)}</td>
      <td>
        <span className="desc">{current.payee}</span>
        {current.bankAccount && (
          <>
            <br />
            <span className="fine">{current.bankAccount}</span>
          </>
        )}
      </td>
      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>{money}</td>
      {editing ? (
        <>
          <td>
            <CategoryPicker
              txnType={current.txnType}
              accounts={accounts}
              bankOptions={bankOptions}
              accountId={accountId}
              setAccountId={setAccountId}
              bankId={bankId}
              setBankId={setBankId}
            />
          </td>
          {showClass && (
            <td>
              <Combobox
                options={classOptions}
                value={classId}
                onChange={setClassId}
                placeholder="None"
                ariaLabel="Class"
                allowNone
              />
            </td>
          )}
        </>
      ) : (
        <>
          <td>{label}</td>
          {showClass && <td>{current.className ?? ""}</td>}
        </>
      )}
      <td title={`${by.email} · ${new Date(by.at).toLocaleString("en-US", { timeZone: "America/New_York" })}`}>
        <span style={{ textTransform: "capitalize" }}>{byName}</span>
        <br />
        <span className="fine">{byWhen}</span>
      </td>
      <td style={{ whiteSpace: "nowrap" }}>
        {editing ? (
          <>
            <button className="btn" onClick={save} disabled={pending}>
              {pending ? "Saving…" : "Save to QBO"}
            </button>{" "}
            <button className="btn ghost" onClick={() => setEditing(false)} disabled={pending}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button className="btn ghost" onClick={() => { setSaved(false); setEditing(true); }}>
              Edit
            </button>
            {saved && (
              <>
                {" "}
                <span className="pill ok">Updated in QBO</span>
              </>
            )}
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
