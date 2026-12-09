import { redirect } from "next/navigation";
import { getSession } from "@/lib/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { qboStatus } from "@/lib/qbo/auth";
import { fetchPayrollMapping, type PayrollMapping, type PayrollParse } from "@/lib/payroll";
import { money } from "@/lib/reports-shared";
import { PayrollClient } from "./payroll-client";
import { MappingForm } from "./mapping-form";

export const dynamic = "force-dynamic";

type Run = {
  id: string;
  pay_date: string;
  totals: { parse: PayrollParse; recordedOnly?: boolean };
  qbo_journal_id: string | null;
  created_by: string;
  created_at: string;
};

export default async function PayrollPage() {
  const session = await getSession();
  if (!session) redirect("/denied");
  if (session.role === "board") redirect("/reports");

  const status = await qboStatus();
  let mapping: PayrollMapping | null = null;
  try {
    mapping = await fetchPayrollMapping();
  } catch {
    mapping = null;
  }

  const admin = createAdminClient();
  const { data: runs } = await admin
    .from("payroll_runs")
    .select("id, pay_date, totals, qbo_journal_id, created_by, created_at")
    .order("pay_date", { ascending: false })
    .limit(24);

  return (
    <section className="panel">
      <h1>Payroll</h1>
      <p className="sub">
        Upload the monthly payroll details PDF and the journal entry is posted
        to QuickBooks the way the bookkeeper used to do it: gross wages,
        housing, employer taxes and retirement as expenses, offset into the
        payroll liability accounts. The payroll drafts in the bank feed then
        get categorized to those liability accounts in Uncats.
      </p>

      {!status.connected ? (
        <p className="notice">QuickBooks isn&apos;t connected (Settings).</p>
      ) : mapping === null ? (
        <p className="notice error">
          Payroll isn&apos;t set up in the database yet. Run migration 0007 in
          Supabase first.
        </p>
      ) : (
        <PayrollClient />
      )}

      <h2 className="rpt-h" style={{ marginTop: 34 }}>Posted runs</h2>
      {!runs || runs.length === 0 ? (
        <p className="notice">Nothing posted yet.</p>
      ) : (
        <div className="tscroll">
          <table>
            <thead>
              <tr>
                <th>Pay date</th>
                <th>Checks</th>
                <th style={{ textAlign: "right" }}>Employer cost</th>
                <th style={{ textAlign: "right" }}>Net pay</th>
                <th>Journal</th>
                <th>Posted by</th>
              </tr>
            </thead>
            <tbody>
              {(runs as Run[]).map((r) => (
                <tr key={r.id}>
                  <td>{r.pay_date}</td>
                  <td>{r.totals.parse.checks.length}</td>
                  <td style={{ textAlign: "right" }}>
                    {money(r.totals.parse.totals.employerCost)}
                  </td>
                  <td style={{ textAlign: "right" }}>
                    {money(r.totals.parse.totals.netPay)}
                  </td>
                  <td>
                    {r.qbo_journal_id ? `#${r.qbo_journal_id}` : "—"}
                    {r.totals.recordedOnly && (
                      <>
                        <br />
                        <span className="fine">Entered in QuickBooks directly</span>
                      </>
                    )}
                  </td>
                  <td className="fine">{r.created_by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {mapping && session.role === "admin" && (
        <>
          <h2 className="rpt-h" style={{ marginTop: 34 }}>Accounts</h2>
          <MappingForm mapping={mapping} />
        </>
      )}
    </section>
  );
}
