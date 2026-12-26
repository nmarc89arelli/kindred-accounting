"use client";

import { useMemo, useState } from "react";
import type { Option, UncatTxn } from "@/lib/qbo/uncats";
import { Combobox } from "@/components/combobox";
import { UncatRow } from "./row";

const ALL = "__all";

// Same idea as the server-side payee matching: bank-feed descriptions often
// differ only by store numbers or reference digits, so those are stripped to
// group them as one vendor.
function vendorKey(payee: string): string {
  return payee
    .toLowerCase()
    .replace(/[#*0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
}

export function UncatList({
  rows,
  expenseOpts,
  depositOpts,
  classOpts,
  transferOpts,
}: {
  rows: UncatTxn[];
  expenseOpts: Option[];
  depositOpts: Option[];
  classOpts: Option[];
  transferOpts: Option[];
}) {
  const [vendor, setVendor] = useState(ALL);

  const vendors = useMemo(() => {
    const groups = new Map<string, { names: Map<string, number>; count: number; total: number }>();
    for (const r of rows) {
      const key = vendorKey(r.payee) || r.payee;
      let g = groups.get(key);
      if (!g) {
        g = { names: new Map(), count: 0, total: 0 };
        groups.set(key, g);
      }
      g.count += 1;
      g.total += r.amount;
      g.names.set(r.payee, (g.names.get(r.payee) ?? 0) + 1);
    }
    const list = [...groups.entries()].map(([key, g]) => {
      // Show the spelling that appears most often in this group.
      const name = [...g.names.entries()].sort((a, b) => b[1] - a[1])[0][0];
      return { key, name, count: g.count };
    });
    list.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    return list;
  }, [rows]);

  // If the selected vendor has nothing left (everything was posted and the
  // list refreshed), fall back to showing all.
  const activeKey = vendors.some((v) => v.key === vendor) ? vendor : ALL;

  const options: Option[] = [
    { id: ALL, name: `All vendors (${rows.length})` },
    ...vendors.map((v) => ({ id: v.key, name: `${v.name} (${v.count})` })),
  ];

  const shown = activeKey === ALL ? rows : rows.filter((r) => (vendorKey(r.payee) || r.payee) === activeKey);
  const shownTotal = shown.reduce((sum, r) => sum + r.amount, 0);
  const showClass = classOpts.length > 0;

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", margin: "0 0 14px" }}>
        <div style={{ width: 320, maxWidth: "100%" }}>
          <Combobox
            options={options}
            value={activeKey}
            onChange={setVendor}
            placeholder="Filter by vendor"
            ariaLabel="Filter by vendor"
          />
        </div>
        {activeKey !== ALL && (
          <>
            <span className="fine">
              {shown.length} {shown.length === 1 ? "transaction" : "transactions"} ·{" "}
              {shownTotal.toLocaleString("en-US", { style: "currency", currency: "USD" })}
            </span>
            <button className="btn ghost" onClick={() => setVendor(ALL)}>
              Clear
            </button>
          </>
        )}
      </div>
      <div className="tscroll">
        <table className="zebra">
          <thead>
            <tr>
              <th>Date</th>
              <th>Transaction</th>
              <th style={{ textAlign: "right" }}>Amount</th>
              <th>Category</th>
              {showClass && <th>Class</th>}
              <th></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <UncatRow
                key={`${r.txnType}-${r.id}`}
                txn={r}
                accounts={r.txnType === "Purchase" ? expenseOpts : depositOpts}
                classOptions={classOpts}
                transferOptions={transferOpts}
              />
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
