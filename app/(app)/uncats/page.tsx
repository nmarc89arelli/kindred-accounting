import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/roles";
import { QboDisconnectedError, qboStatus } from "@/lib/qbo/auth";
import {
  classes,
  expenseAccounts,
  incomeAccounts,
  listUncats,
  transferAccounts,
  type UncatTxn,
} from "@/lib/qbo/uncats";
import { recentPosts, type PostedUncat } from "@/lib/uncat-history";
import { UncatRow } from "./row";
import { PostedRow } from "./posted-row";

export const dynamic = "force-dynamic";

export default async function UncatsPage() {
  const session = await getSession();
  if (!session) redirect("/denied");
  if (session.role === "board") redirect("/reports");

  const status = await qboStatus();
  if (!status.connected) {
    return (
      <section className="panel">
        <h1>Uncats</h1>
        <p className="notice">
          QuickBooks isn&apos;t connected.{" "}
          {session.role === "admin" ? (
            <Link href="/settings">Connect it in Settings.</Link>
          ) : (
            "Ask Nate to connect it in Settings."
          )}
        </p>
      </section>
    );
  }

  let rows: UncatTxn[] = [];
  let expenseOpts: { id: string; name: string }[] = [];
  let incomeOpts: { id: string; name: string }[] = [];
  let classOpts: { id: string; name: string }[] = [];
  let transferOpts: { id: string; name: string }[] = [];
  let posted: PostedUncat[] = [];
  let loadError: string | null = null;

  try {
    [rows, expenseOpts, incomeOpts, classOpts, transferOpts, posted] = await Promise.all([
      listUncats(),
      expenseAccounts(),
      incomeAccounts(),
      classes(),
      transferAccounts(),
      recentPosts(),
    ]);
  } catch (e) {
    loadError =
      e instanceof QboDisconnectedError
        ? e.message
        : `Couldn't load from QuickBooks: ${(e as Error).message}`;
  }

  // Money in is usually income, but a refund belongs against the expense
  // account the original purchase hit, so deposits get both lists.
  const depositOpts = [...incomeOpts, ...expenseOpts];

  return (
    <section className="panel">
      <h1>Uncats{rows.length > 0 ? ` · ${rows.length}` : ""}</h1>

      {loadError ? (
        <p className="notice error">{loadError}</p>
      ) : rows.length === 0 ? (
        <p className="notice">
          Nothing uncategorized. Either the books are caught up, or the bank
          feed rules aren&apos;t adding transactions to Uncategorized Expense /
          Income yet (QuickBooks → Transactions → Rules).
        </p>
      ) : (
        <div className="tscroll">
          <table className="zebra">
            <thead>
              <tr>
                <th>Date</th>
                <th>Transaction</th>
                <th style={{ textAlign: "right" }}>Amount</th>
                <th>Category</th>
                {classOpts.length > 0 && <th>Class</th>}
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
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
      )}
      {!loadError && posted.length > 0 && (
        <>
          <h2 className="rpt-h" style={{ marginTop: 34 }}>
            Recently posted
          </h2>
          <p className="sub">
            Last 45 days. Edit changes the category or transfer account and
            updates the transaction in QuickBooks.
          </p>
          <div className="tscroll">
            <table className="zebra">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Transaction</th>
                  <th style={{ textAlign: "right" }}>Amount</th>
                  <th>Category</th>
                  {classOpts.length > 0 && <th>Class</th>}
                  <th>Categorized by</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {posted.map((p) => (
                  <PostedRow
                    key={`${p.txnType}-${p.id}`}
                    post={p}
                    accounts={p.txnType === "Purchase" ? expenseOpts : depositOpts}
                    classOptions={classOpts}
                    transferOptions={transferOpts}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
