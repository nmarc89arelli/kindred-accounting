import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { GivingTotals } from "@/lib/tithely";
import type { MoneyLine } from "@/lib/qbo/boardnumbers";

export type BudgetLine = {
  id: string;
  year: number;
  section: string;
  section_sort: number;
  label: string;
  amount: number;
  qbo_account: string | null;
  computed: "levy" | "outreach" | null;
  sort: number;
};

export type MonthlyLine = {
  label: string;
  budget: number;
  actual: number | null; // null = no QuickBooks match found
  computed?: "levy" | "outreach";
  // For computed lines: what QuickBooks actually shows posted for that
  // account this month, so a wrong transfer is visible.
  qbActual?: number;
};

export type MonthlySection = {
  label: string;
  lines: MonthlyLine[];
  subtotal: { budget: number; actual: number };
};

export type MonthlyTotals = {
  kind: "monthly_numbers";
  sections: MonthlySection[];
  totals: { budget: number; actual: number };
  income: { label: string; actual: number }; // report month gross T+O+C giving (before fees)
  surplus: number; // income − total actual expenses
  kindBase: { period: string; net: number }; // prior month gross giving the 10% is taken on (field name kept for stored data)
  unmatched: { label: string; amount: number }[]; // QBO expense accounts no line claimed
  unmatchedTotal: number;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function priorPeriod(period: string): string {
  const [y, m] = period.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

type FlatAccount = { label: string; amount: number; children: string[] };

// Flatten the P&L expense tree into label → {amount, descendant labels}.
function flatten(lines: MoneyLine[], into: Map<string, FlatAccount>): string[] {
  const keys: string[] = [];
  for (const l of lines) {
    const key = norm(l.label);
    const children = l.lines ? flatten(l.lines, into) : [];
    // First occurrence wins; duplicate account names across sections are rare
    // and surface in the unmatched list if the wrong one is claimed.
    if (!into.has(key)) {
      into.set(key, { label: l.label, amount: l.amount, children });
    }
    keys.push(key, ...children);
  }
  return keys;
}

// Gross tithes + offerings + charity giving (before fees) for a month,
// from that month's stored giving report.
async function givingGross(period: string): Promise<number | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("reports")
    .select("totals")
    .eq("type", "giving")
    .eq("period", period)
    .maybeSingle();
  if (!data) return null;
  return (data.totals as GivingTotals).toc.amount;
}

export async function fetchBudgetLines(year: number): Promise<BudgetLine[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("budget_lines")
    .select("*")
    .eq("year", year)
    .order("section_sort")
    .order("sort");
  if (error) throw new Error(error.message);
  return (data ?? []).map((b) => ({ ...b, amount: Number(b.amount) }));
}

export async function computeMonthlyNumbers(period: string): Promise<MonthlyTotals> {
  const year = Number(period.slice(0, 4));
  const prior = priorPeriod(period);

  const [budget, incomeGross, kindGross] = await Promise.all([
    fetchBudgetLines(year),
    givingGross(period),
    givingGross(prior),
  ]);

  if (budget.length === 0) {
    throw new Error(
      `No ${year} budget is set up yet. Add it under Reports → Budget first.`
    );
  }
  if (incomeGross === null) {
    throw new Error(
      `The giving report for this month isn't generated yet. Upload the Tithe.ly export first; the sheet's income row comes from it.`
    );
  }
  if (kindGross === null) {
    throw new Error(
      `The prior month's giving report isn't in the app, and KIND (10%) is calculated from it. Upload that month's Tithe.ly export first.`
    );
  }

  // KIND: 10% of prior month gross giving (before fees); 3% levy, 7% outreach,
  // exact to the cent.
  const kindTotal = r2(kindGross * 0.1);
  const levy = r2(kindGross * 0.03);
  const outreach = r2(kindTotal - levy);

  // P&L actuals for the report month.
  const { fetchBoardTotals } = await import("@/lib/qbo/boardnumbers");
  const pl = await fetchBoardTotals(period);
  const accounts = new Map<string, FlatAccount>();
  flatten(pl.expenseSections, accounts);

  const claimed = new Set<string>();
  const sections: MonthlySection[] = [];

  for (const b of budget) {
    let section = sections.find((s) => s.label === b.section);
    if (!section) {
      section = { label: b.section, lines: [], subtotal: { budget: 0, actual: 0 } };
      sections.push(section);
    }

    let actual: number | null;
    let computed: "levy" | "outreach" | undefined;
    let qbActual: number | undefined;
    if (b.computed) {
      actual = b.computed === "levy" ? levy : outreach;
      computed = b.computed;
      // Claim the matching QBO account (if named) and keep its posted amount
      // as a cross-check against the calculated percentage.
      const key = norm(b.qbo_account ?? b.label);
      const hit = accounts.get(key);
      if (hit && !claimed.has(key)) {
        qbActual = hit.amount;
        claimed.add(key);
        for (const c of hit.children) claimed.add(c);
      }
    } else {
      const key = norm(b.qbo_account ?? b.label);
      const hit = accounts.get(key);
      if (hit && !claimed.has(key)) {
        actual = hit.amount;
        claimed.add(key);
        for (const c of hit.children) claimed.add(c);
      } else {
        actual = null;
      }
    }

    section.lines.push({ label: b.label, budget: b.amount, actual, computed, qbActual });
    section.subtotal.budget = r2(section.subtotal.budget + b.amount);
    if (actual !== null) section.subtotal.actual = r2(section.subtotal.actual + actual);
  }

  const totals = sections.reduce(
    (t, s) => ({
      budget: r2(t.budget + s.subtotal.budget),
      actual: r2(t.actual + s.subtotal.actual),
    }),
    { budget: 0, actual: 0 }
  );

  // Expense accounts in QuickBooks that nothing on the sheet claimed.
  // Walk the tree top-down: a claimed node covers its whole subtree, and an
  // unclaimed node is reported once, without also reporting its children.
  const unmatched: { label: string; amount: number }[] = [];
  const hasClaimedDescendant = (l: MoneyLine): boolean =>
    l.lines?.some((c) => claimed.has(norm(c.label)) || hasClaimedDescendant(c)) ??
    false;
  const walk = (lines: MoneyLine[]) => {
    for (const l of lines) {
      if (claimed.has(norm(l.label))) continue;
      if (hasClaimedDescendant(l)) {
        // Part of this group is on the sheet; report only the leftover pieces.
        walk(l.lines ?? []);
      } else if (l.amount !== 0) {
        unmatched.push({ label: l.label, amount: l.amount });
      } else if (l.lines) {
        walk(l.lines);
      }
    }
  };
  walk(pl.expenseSections);
  const unmatchedTotal = r2(unmatched.reduce((s, u) => s + u.amount, 0));

  return {
    kind: "monthly_numbers",
    sections,
    totals,
    income: { label: "Tithes & Offerings", actual: incomeGross },
    surplus: r2(incomeGross - totals.actual),
    kindBase: { period: prior, net: kindGross },
    unmatched,
    unmatchedTotal,
  };
}
