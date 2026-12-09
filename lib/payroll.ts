import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { createAdminClient } from "@/lib/supabase/admin";

const MODEL = "claude-sonnet-5-5";
const r2 = (n: number) => Math.round(n * 100) / 100;

export type PayrollCheck = {
  name: string;
  regular: number; // gross pay excluding housing
  housing: number;
  employeeTaxes: number;
  deductions: number; // employee-side withholdings (Guidestone Roth etc.)
  employerTaxes: number;
  employerContributions: number;
  netPay: number;
};

export type PayrollParse = {
  payDate: string; // YYYY-MM-DD
  checks: PayrollCheck[];
  totals: {
    regular: number;
    housing: number;
    employeeTaxes: number;
    deductions: number;
    employerTaxes: number;
    employerContributions: number;
    netPay: number;
    employerCost: number; // regular + housing + employer taxes + employer contributions
  };
};

export type PayrollMapping = {
  wages: string;
  housing: string;
  employerTaxes: string;
  retirement: string;
  wagesPayable: string;
  taxesPayable: string;
  retirementPayable: string;
};

export type JournalLine = {
  account: string; // fully qualified name
  type: "Debit" | "Credit";
  amount: number;
  description: string;
};

const PROMPT = `This is a payroll details report for one pay run. Extract every
employee paycheck into JSON with this exact shape and nothing else (no prose,
no code fences):

{
  "payDate": "YYYY-MM-DD",
  "checks": [
    {
      "name": "Last, First",
      "regular": 0.00,        // GROSS PAY (regular earnings, excluding housing)
      "housing": 0.00,        // HOUSING allowance earnings, 0 if none
      "employeeTaxes": 0.00,  // TOTAL EMPLOYEE TAXES withheld
      "deductions": 0.00,     // TOTAL DEDUCTIONS (employee-side, e.g. retirement)
      "employerTaxes": 0.00,  // TOTAL EMPLOYER TAXES
      "employerContributions": 0.00, // TOTAL employer CONTRIBUTIONS
      "netPay": 0.00
    }
  ]
}

Use numbers, not strings. Every check in the report must appear once.`;

export async function parsePayrollPdf(pdf: Buffer): Promise<PayrollParse> {
  const client = new Anthropic();
  const res = await client.messages.create({
    model: MODEL,
    max_tokens: 2000,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "document",
            source: {
              type: "base64",
              media_type: "application/pdf",
              data: pdf.toString("base64"),
            },
          },
          { type: "text", text: PROMPT },
        ],
      },
    ],
  });

  const text = res.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < 0) throw new Error("Couldn't read the payroll PDF.");

  let raw: { payDate?: string; checks?: Partial<PayrollCheck>[] };
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new Error("Couldn't read the payroll PDF.");
  }
  if (!raw.payDate || !/^\d{4}-\d{2}-\d{2}$/.test(raw.payDate) || !raw.checks?.length) {
    throw new Error("The PDF doesn't look like a payroll details report.");
  }

  const checks: PayrollCheck[] = raw.checks.map((c) => ({
    name: String(c.name ?? "Unknown").slice(0, 80),
    regular: r2(Number(c.regular ?? 0)),
    housing: r2(Number(c.housing ?? 0)),
    employeeTaxes: r2(Number(c.employeeTaxes ?? 0)),
    deductions: r2(Number(c.deductions ?? 0)),
    employerTaxes: r2(Number(c.employerTaxes ?? 0)),
    employerContributions: r2(Number(c.employerContributions ?? 0)),
    netPay: r2(Number(c.netPay ?? 0)),
  }));

  // Every check must satisfy net = regular + housing − employee taxes − deductions.
  const bad = checks.filter(
    (c) =>
      Math.abs(c.regular + c.housing - c.employeeTaxes - c.deductions - c.netPay) > 0.015
  );
  if (bad.length > 0) {
    throw new Error(
      `The numbers don't add up for: ${bad.map((b) => b.name).join(", ")}. ` +
        `Net pay must equal gross + housing minus withholdings. Re-export the PDF and try again.`
    );
  }

  const sum = (f: (c: PayrollCheck) => number) => r2(checks.reduce((s, c) => s + f(c), 0));
  const totals = {
    regular: sum((c) => c.regular),
    housing: sum((c) => c.housing),
    employeeTaxes: sum((c) => c.employeeTaxes),
    deductions: sum((c) => c.deductions),
    employerTaxes: sum((c) => c.employerTaxes),
    employerContributions: sum((c) => c.employerContributions),
    netPay: sum((c) => c.netPay),
    employerCost: 0,
  };
  totals.employerCost = r2(
    totals.regular + totals.housing + totals.employerTaxes + totals.employerContributions
  );

  return { payDate: raw.payDate, checks, totals };
}

export async function fetchPayrollMapping(): Promise<PayrollMapping> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("payroll_settings")
    .select("mapping")
    .eq("id", true)
    .single();
  if (error) throw new Error("Payroll settings missing. Run migration 0007 first.");
  return data.mapping as PayrollMapping;
}

// Build the balanced journal entry the bookkeeper used to make by hand.
export function buildJournalLines(
  parse: PayrollParse,
  mapping: PayrollMapping
): JournalLine[] {
  const t = parse.totals;
  const lines: JournalLine[] = [];
  const add = (account: string, type: "Debit" | "Credit", amount: number, description: string) => {
    if (amount > 0) lines.push({ account, type, amount: r2(amount), description });
  };

  add(mapping.wages, "Debit", t.regular, "Gross wages");
  add(mapping.housing, "Debit", t.housing, "Clergy housing allowance");
  add(mapping.employerTaxes, "Debit", t.employerTaxes, "Employer payroll taxes");
  add(mapping.retirement, "Debit", t.employerContributions, "Employer retirement contributions");
  add(mapping.wagesPayable, "Credit", t.netPay, "Net pay");
  add(mapping.taxesPayable, "Credit", r2(t.employeeTaxes + t.employerTaxes), "Payroll taxes to remit");
  add(
    mapping.retirementPayable,
    "Credit",
    r2(t.deductions + t.employerContributions),
    "Retirement to remit"
  );

  const debits = r2(
    lines.filter((l) => l.type === "Debit").reduce((s, l) => s + l.amount, 0)
  );
  const credits = r2(
    lines.filter((l) => l.type === "Credit").reduce((s, l) => s + l.amount, 0)
  );
  if (Math.abs(debits - credits) > 0.01) {
    throw new Error(
      `Journal doesn't balance (debits $${debits.toFixed(2)}, credits $${credits.toFixed(2)}).`
    );
  }
  return lines;
}
