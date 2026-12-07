"use client";

import { useState, useTransition } from "react";
import type { UncatTxn, Option } from "@/lib/qbo/uncats";
import { Combobox } from "@/components/combobox";
import { postCategorization } from "./actions";
import {
  CategoryPicker,
  bankChoices,
  fmtDate,
  resolveTarget,
  transferLabel,
} from "./category-picker";

export function UncatRow({
  txn,
  accounts,
  classOptions,
  transferOptions,
}: {
  txn: UncatTxn;
  accounts: Option[];
  classOptions: Option[];
  transferOptions: Option[];
}) {
  const bankOptions = bankChoices(transferOptions, txn.bankAccount);
  const [accountId, setAccountId] = useState(txn.suggestionAccountId ?? "");
  const [bankId, setBankId] = useState("");
  const [classId, setClassId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [posted, setPosted] = useState<{ label: string; isTransfer: boolean } | null>(null);
  const [pending, startTransition] = useTransition();

  const money = (txn.txnType === "Deposit" ? "+" : "") +
    txn.amount.toLocaleString("en-US", { style: "currency", currency: "USD" });
  const showClass = classOptions.length > 0;

  function post() {
    setError(null);
    const target = resolveTarget(accountId, bankId, accounts, bankOptions);
    if (!target.account) {
      setError(target.error ?? "Pick a category first.");
      return;
    }
    const account = target.account;
    const cls = classOptions.find((c) => c.id === classId);
    startTransition(async () => {
      const result = await postCategorization({
        txnType: txn.txnType,
        id: txn.id,
        accountId: account.id,
        accountName: account.name,
        classId: cls?.id,
        className: cls?.name,
        payee: txn.payee,
        amount: txn.amount,
        date: txn.date,
        bankAccount: txn.bankAccount,
        isTransfer: target.isTransfer,
      });
      if (result.error) setError(result.error);
      else
        setPosted({
          label: target.isTransfer ? transferLabel(txn.txnType, account.name) : account.name,
          isTransfer: target.isTransfer,
        });
    });
  }

  if (posted) {
    return (
      <tr style={{ color: "var(--muted)" }}>
        <td>{fmtDate(txn.date)}</td>
        <td>
          <span style={{ textDecoration: "line-through" }}>{txn.payee}</span>
        </td>
        <td style={{ textAlign: "right" }}>{money}</td>
        <td colSpan={showClass ? 2 : 1}>
          {posted.label}
          {posted.isTransfer && txn.pairHint && (
            <>
              <br />
              <span className="fine" style={{ color: "var(--danger)" }}>
                Don&apos;t also post the {pairLabel(txn.pairHint)}. Delete that one
                in QuickBooks or this transfer will be counted twice.
              </span>
            </>
          )}
        </td>
        <td>
          <span className="pill ok">Posted to QBO</span>
        </td>
      </tr>
    );
  }

  return (
    <tr>
      <td>{fmtDate(txn.date)}</td>
      <td>
        <span className="desc">{txn.payee}</span>
        <br />
        <span className="fine">
          {txn.bankAccount}
          {txn.memo && txn.memo !== txn.payee ? ` · ${txn.memo.slice(0, 60)}` : ""}
        </span>
        {txn.pairHint && (
          <>
            <br />
            <span className="fine" style={{ color: "var(--warn, #b7791f)" }}>
              Possible transfer: matches the {pairLabel(txn.pairHint)}
            </span>
          </>
        )}
        {txn.suggestionAccountName && (
          <>
            <br />
            <span className="fine" style={{ color: "var(--ok)" }}>
              Suggested: {txn.suggestionAccountName} (used {txn.suggestionCount}
              {txn.suggestionCount === 1 ? " time" : " times"})
            </span>
          </>
        )}
      </td>
      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>{money}</td>
      <td>
        <CategoryPicker
          txnType={txn.txnType}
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
      <td>
        <button className="btn" onClick={post} disabled={pending}>
          {pending ? "Posting…" : "Post"}
        </button>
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

function pairLabel(p: NonNullable<UncatTxn["pairHint"]>) {
  const kind = p.txnType === "Deposit" ? "deposit into" : "withdrawal from";
  return `${kind} ${p.bankAccount} on ${fmtDate(p.date)}`;
}
