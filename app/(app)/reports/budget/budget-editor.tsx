"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import type { BudgetLine } from "@/lib/monthlynumbers";
import {
  addBudgetLine,
  copyBudgetYear,
  deleteBudgetLine,
  saveBudgetLine,
} from "./actions";

export function BudgetEditor({ year, lines }: { year: number; lines: BudgetLine[] }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const sections: { label: string; lines: BudgetLine[] }[] = [];
  for (const l of lines) {
    let s = sections.find((x) => x.label === l.section);
    if (!s) {
      s = { label: l.section, lines: [] };
      sections.push(s);
    }
    s.lines.push(l);
  }

  function run(fn: () => Promise<{ error?: string }>) {
    setError(null);
    startTransition(async () => {
      const r = await fn();
      if (r.error) setError(r.error);
    });
  }

  return (
    <div>
      <p style={{ margin: "0 0 14px", display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Link className="btn ghost" href={`/reports/budget?year=${year - 1}`}>
          {year - 1}
        </Link>
        <Link className="btn ghost" href={`/reports/budget?year=${year + 1}`}>
          {year + 1}
        </Link>
        {lines.length === 0 && (
          <button
            className="btn"
            disabled={pending}
            onClick={() => run(() => copyBudgetYear(year - 1, year))}
          >
            Copy {year - 1} budget into {year}
          </button>
        )}
        <Link className="btn ghost" href="/reports">
          Back to reports
        </Link>
      </p>

      {error && <p className="notice error" style={{ marginBottom: 12 }}>{error}</p>}

      {lines.length === 0 ? (
        <p className="notice">No {year} budget yet. Copy last year&apos;s or add lines below.</p>
      ) : (
        sections.map((s) => (
          <div key={s.label} style={{ marginBottom: 20 }}>
            <h2 className="rpt-h">{s.label}</h2>
            <div className="tscroll">
              <table style={{ minWidth: 640 }}>
                <thead>
                  <tr>
                    <th>Line</th>
                    <th style={{ textAlign: "right" }}>Monthly budget</th>
                    <th>QuickBooks account (if different)</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {s.lines.map((l) => (
                    <Row key={l.id} line={l} pending={pending} run={run} />
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}

      <AddRow year={year} sections={sections.map((s) => s.label)} pending={pending} run={run} />
    </div>
  );
}

function Row({
  line,
  pending,
  run,
}: {
  line: BudgetLine;
  pending: boolean;
  run: (fn: () => Promise<{ error?: string }>) => void;
}) {
  const [label, setLabel] = useState(line.label);
  const [amount, setAmount] = useState(String(line.amount));
  const [qbo, setQbo] = useState(line.qbo_account ?? "");
  const dirty =
    label !== line.label ||
    Number(amount) !== line.amount ||
    (qbo.trim() || null) !== line.qbo_account;

  return (
    <tr>
      <td>
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          aria-label="Line name"
          style={{ width: 220 }}
        />
        {line.computed && (
          <span className="fine">
            {line.computed === "payroll_gross"
              ? " calculated (gross pay from the month's payroll)"
              : ` calculated (${line.computed === "levy" ? "3%" : "7%"} of prior-month giving)`}
          </span>
        )}
      </td>
      <td style={{ textAlign: "right" }}>
        <input
          type="text"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          aria-label="Monthly budget amount"
          style={{ width: 110, textAlign: "right" }}
        />
      </td>
      <td>
        <input
          type="text"
          value={qbo}
          onChange={(e) => setQbo(e.target.value)}
          placeholder="Same as line name"
          title="One QuickBooks account, or several separated by commas"
          aria-label="QuickBooks account override"
          style={{ width: 220 }}
        />
      </td>
      <td style={{ whiteSpace: "nowrap" }}>
        <button
          className="btn"
          disabled={pending || !dirty}
          onClick={() =>
            run(() =>
              saveBudgetLine({
                id: line.id,
                label,
                amount: Number(amount.replace(/[$,]/g, "")),
                qbo_account: qbo.trim() || null,
              })
            )
          }
        >
          Save
        </button>{" "}
        {!line.computed && (
          <button
            className="btn ghost"
            disabled={pending}
            onClick={() => run(() => deleteBudgetLine(line.id))}
          >
            Delete
          </button>
        )}
      </td>
    </tr>
  );
}

function AddRow({
  year,
  sections,
  pending,
  run,
}: {
  year: number;
  sections: string[];
  pending: boolean;
  run: (fn: () => Promise<{ error?: string }>) => void;
}) {
  const [section, setSection] = useState(sections[0] ?? "");
  const [newSection, setNewSection] = useState("");
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");

  return (
    <div style={{ marginTop: 8 }}>
      <h2 className="rpt-h">Add a line</h2>
      <div className="formrow" style={{ alignItems: "center" }}>
        <select
          value={section}
          onChange={(e) => setSection(e.target.value)}
          aria-label="Section"
          style={{ flex: "0 0 auto" }}
        >
          {sections.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
          <option value="">New section…</option>
        </select>
        {section === "" && (
          <input
            type="text"
            value={newSection}
            onChange={(e) => setNewSection(e.target.value)}
            placeholder="New section name"
            aria-label="New section name"
            style={{ width: 200, flex: "0 0 auto" }}
          />
        )}
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Line name"
          aria-label="New line name"
          style={{ width: 200, flex: "0 0 auto" }}
        />
        <input
          type="text"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="0.00"
          aria-label="New line amount"
          style={{ width: 110, flex: "0 0 auto" }}
        />
        <button
          className="btn"
          disabled={pending}
          onClick={() => {
            run(() =>
              addBudgetLine({
                year,
                section: section || newSection,
                label,
                amount: Number(amount.replace(/[$,]/g, "") || "0"),
              })
            );
            setLabel("");
            setAmount("");
          }}
        >
          Add line
        </button>
      </div>
    </div>
  );
}
