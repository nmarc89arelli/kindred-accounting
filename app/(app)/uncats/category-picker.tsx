"use client";

import type { Option } from "@/lib/qbo/uncats";
import { Combobox } from "@/components/combobox";

export const TRANSFER = "__transfer";

// Category list with a single "Transfer" choice. Picking Transfer reveals a
// second picker with Kindred's other bank / card accounts (never the account
// the transaction is already in).
export function bankChoices(transferOptions: Option[], ownBank: string): Option[] {
  return transferOptions.filter((t) => t.name !== ownBank);
}

export function CategoryPicker({
  txnType,
  accounts,
  bankOptions,
  accountId,
  setAccountId,
  bankId,
  setBankId,
}: {
  txnType: "Purchase" | "Deposit";
  accounts: Option[];
  bankOptions: Option[];
  accountId: string;
  setAccountId: (id: string) => void;
  bankId: string;
  setBankId: (id: string) => void;
}) {
  const options: Option[] =
    bankOptions.length > 0 ? [{ id: TRANSFER, name: "Transfer" }, ...accounts] : accounts;
  return (
    <>
      <Combobox
        options={options}
        value={accountId}
        onChange={setAccountId}
        placeholder="Search categories"
        ariaLabel="Category"
      />
      {accountId === TRANSFER && (
        <div style={{ marginTop: 6 }}>
          <Combobox
            options={bankOptions}
            value={bankId}
            onChange={setBankId}
            placeholder={txnType === "Deposit" ? "Transfer from account" : "Transfer to account"}
            ariaLabel="Transfer account"
          />
        </div>
      )}
    </>
  );
}

// Resolves the picker state to the QBO account to post to.
export function resolveTarget(
  accountId: string,
  bankId: string,
  accounts: Option[],
  bankOptions: Option[]
): { account?: Option; isTransfer: boolean; error?: string } {
  if (accountId === TRANSFER) {
    const account = bankOptions.find((b) => b.id === bankId);
    return account
      ? { account, isTransfer: true }
      : { isTransfer: true, error: "Pick the account for the transfer." };
  }
  const account = accounts.find((a) => a.id === accountId);
  return account ? { account, isTransfer: false } : { isTransfer: false, error: "Pick a category first." };
}

export function transferLabel(txnType: "Purchase" | "Deposit", bankName: string) {
  return `Transfer ${txnType === "Deposit" ? "from" : "to"} ${bankName}`;
}

export function fmtDate(iso: string) {
  const [y, m, d] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${Number(m)}/${Number(d)}/${y.slice(2)}`;
}
