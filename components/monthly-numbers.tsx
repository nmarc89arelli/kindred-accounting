import type { MonthlyTotals } from "@/lib/monthlynumbers";
import { money, monthLabel } from "@/lib/reports-shared";

export function MonthlyNumbers({
  period,
  totals,
  generatedAt,
  showFlags,
}: {
  period: string;
  totals: MonthlyTotals;
  generatedAt: string;
  showFlags: boolean; // staff view shows mismatch/unmatched warnings
}) {
  const t = totals;
  const kindMismatch = (l: { actual: number | null; qbActual?: number }) =>
    l.qbActual !== undefined &&
    l.actual !== null &&
    Math.abs(l.qbActual - l.actual) > 0.01;

  return (
    <div>
      <h1
        style={{
          fontFamily: "var(--display)",
          fontSize: 26,
          textTransform: "uppercase",
          letterSpacing: "0.04em",
          fontWeight: 400,
          margin: "0 0 2px",
        }}
      >
        Monthly Numbers · {monthLabel(period)}
      </h1>
      <p className="sub" style={{ marginBottom: 14 }}>
        Budget vs actual · KIND calculated on {monthLabel(t.kindBase.period)}{" "}
        giving of {money(t.kindBase.net)} · Generated{" "}
        {new Date(generatedAt).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
          timeZone: "America/New_York",
        })}
      </p>
      <div className="tscroll">
        <table style={{ minWidth: 520, maxWidth: 720 }}>
          <thead>
            <tr>
              <th></th>
              <th style={{ textAlign: "right" }}>Budget</th>
              <th style={{ textAlign: "right" }}>Actual</th>
            </tr>
          </thead>
          <tbody>
            {t.sections.map((s) => (
              <SectionRows
                key={s.label}
                section={s}
                showFlags={showFlags}
                kindMismatch={kindMismatch}
              />
            ))}
            <tr style={{ fontWeight: 700 }}>
              <td>Total expenses</td>
              <td className="num" style={{ textAlign: "right" }}>{money(t.totals.budget)}</td>
              <td className="num" style={{ textAlign: "right" }}>{money(t.totals.actual)}</td>
            </tr>
            <tr>
              <td style={{ paddingTop: 18, fontWeight: 700 }}>{t.income.label}</td>
              <td></td>
              <td style={{ textAlign: "right", fontWeight: 700 }}>
                {money(t.income.actual)}
              </td>
            </tr>
            <tr style={{ fontWeight: 700, color: t.surplus >= 0 ? "var(--ok)" : "var(--danger)" }}>
              <td>{t.surplus >= 0 ? "Surplus" : "Deficit"}</td>
              <td></td>
              <td style={{ textAlign: "right" }}>{money(t.surplus)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {showFlags && t.unmatched.length > 0 && (
        <div className="notice" style={{ marginTop: 14 }}>
          <b>
            Not on the sheet ({money(t.unmatchedTotal)} of QuickBooks expenses
            didn&apos;t match any budget line):
          </b>
          <br />
          {t.unmatched.map((u) => (
            <span key={u.label} style={{ display: "inline-block", marginRight: 14 }}>
              {u.label} · {money(u.amount)}
            </span>
          ))}
          <br />
          <span className="fine">
            Rename the budget line to match the QuickBooks account, or set its
            QuickBooks account override on the Budget page, then regenerate.
          </span>
        </div>
      )}
    </div>
  );
}

function SectionRows({
  section,
  showFlags,
  kindMismatch,
}: {
  section: MonthlyTotals["sections"][number];
  showFlags: boolean;
  kindMismatch: (l: { actual: number | null; qbActual?: number }) => boolean;
}) {
  return (
    <>
      <tr>
        <th colSpan={3} style={{ textAlign: "left", paddingTop: 14 }}>
          {section.label}
        </th>
      </tr>
      {section.lines.map((l) => (
        <tr key={l.label}>
          <td>
            {l.label}
            {showFlags && l.actual === null && (
              <>
                {" "}
                <span className="pill warn">No QB match</span>
              </>
            )}
            {showFlags && kindMismatch(l) && (
              <>
                {" "}
                <span className="pill warn">
                  QB shows {money(l.qbActual!)}
                </span>
              </>
            )}
          </td>
          <td style={{ textAlign: "right" }}>{money(l.budget)}</td>
          <td style={{ textAlign: "right" }}>
            {l.actual === null ? "—" : money(l.actual)}
          </td>
        </tr>
      ))}
      <tr style={{ fontWeight: 600, background: "var(--wash)" }}>
        <td>Subtotal</td>
        <td style={{ textAlign: "right" }}>{money(section.subtotal.budget)}</td>
        <td style={{ textAlign: "right" }}>{money(section.subtotal.actual)}</td>
      </tr>
    </>
  );
}
