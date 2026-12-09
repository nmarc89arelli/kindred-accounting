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
  computed: "levy" | "outreach" | "payroll_gross" | null;
  sort: number;
};

export type MonthlyLine = {
  label: string;
  budget: number;
  actual: number | null; // null = no QuickBooks match found
  computed?: "levy" | "outreach" | "payroll_gross";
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
// Normalize hard: lowercase, letters and digits only, so "403B" matches
// "403(b)" and "SIS/ Brotherhood" matches "SIS / Brotherhood".
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

function priorPeriod(period: string): string {
  const [y, m] = period.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

// ---- P&L account tree ------------------------------------------------------

type PlNode = {
  label: string;
  key: string;
  amount: number;
  parent: PlNode | null;
  children: PlNode[];
};

function buildNodes(lines: MoneyLine[], parent: PlNode | null, all: PlNode[]): PlNode[] {
  return lines.map((l) => {
    const node: PlNode = {
      label: l.label,
      key: norm(l.label),
      amount: l.amount,
      parent,
      children: [],
    };
    all.push(node);
    node.children = l.lines ? buildNodes(l.lines, node, all) : [];
    return node;
  });
}

function isDescendantOf(n: PlNode, ancestor: PlNode): boolean {
  for (let p = n.parent; p; p = p.parent) if (p === ancestor) return true;
  return false;
}

// Exact name match first; otherwise a containment match, but only when it is
// unambiguous (exactly one candidate), so "Salaries" can find "Salaries &
// Wages" without ever guessing between two options.
function findNode(all: PlNode[], key: string, taken: Set<PlNode>): PlNode | null {
  if (!key) return null;
  const free = all.filter((n) => !taken.has(n));
  const exact = free.filter((n) => n.key === key);
  if (exact.length > 0) return exact[0];
  const fuzzy = free.filter(
    (n) => n.key.length >= 3 && key.length >= 3 && (n.key.includes(key) || key.includes(n.key))
  );
  return fuzzy.length === 1 ? fuzzy[0] : null;
}

// ---- Payroll ---------------------------------------------------------------

// Gross pay (regular + housing, before any withholding) across every payroll
// run recorded for the month on the Payroll page, posted or recorded-only.
// Salaried checks are salary / 12, so this is the sheet's "salaries divided
// by 12 plus the hourly gross" without hard-coding anyone's salary.
async function payrollGross(period: string): Promise<number | null> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("payroll_runs")
    .select("totals")
    .eq("period", period);
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) return null;
  return r2(
    data.reduce((sum, row) => {
      const t = (row.totals as { parse: { totals: { regular: number; housing: number } } }).parse
        .totals;
      return sum + t.regular + t.housing;
    }, 0)
  );
}

// ---- Giving ----------------------------------------------------------------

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

  let grossPay: number | null = null;
  if (budget.some((b) => b.computed === "payroll_gross")) {
    grossPay = await payrollGross(period);
    if (grossPay === null) {
      throw new Error(
        `No payroll is recorded for this month yet, and Salaries comes from it. Upload the payroll PDF on the Payroll page and post it (or record it, if it's already in QuickBooks) first.`
      );
    }
  }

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
  const all: PlNode[] = [];
  const roots = buildNodes(pl.expenseSections, null, all);

  // Pass 1: match every budget line to an account node. A parent and its
  // sub-accounts can all be separate budget lines; claiming is resolved in
  // pass 2, so match order doesn't matter here.
  // The override can list several accounts separated by commas (e.g.
  // "Utilities, Internet"); the line's actual is their sum. An account with
  // no activity this month just isn't on the P&L and adds nothing.
  const matches = new Map<string, PlNode[]>(); // budget line id → nodes
  const taken = new Set<PlNode>();
  for (const b of budget) {
    const names = b.qbo_account
      ? b.qbo_account.split(",").map((n) => n.trim()).filter(Boolean)
      : [b.label];
    const nodes: PlNode[] = [];
    for (const name of names) {
      const node = findNode(all, norm(name), taken);
      if (node) {
        nodes.push(node);
        taken.add(node);
      }
    }
    if (nodes.length > 0) matches.set(b.id, nodes);
  }
  const matchedNodes = new Set([...matches.values()].flat());

  // Pass 2: a matched node's actual is its total minus any separately matched
  // sub-accounts, so "Team Development" and its sub-line "Volunteer
  // Appreciation" each get their own number and nothing is counted twice.
  const nodeActual = (node: PlNode): number => {
    let amt = node.amount;
    for (const m of matchedNodes) {
      if (m !== node && isDescendantOf(m, node)) amt = r2(amt - m.amount);
    }
    return amt;
  };

  const sections: MonthlySection[] = [];
  for (const b of budget) {
    let section = sections.find((s) => s.label === b.section);
    if (!section) {
      section = { label: b.section, lines: [], subtotal: { budget: 0, actual: 0 } };
      sections.push(section);
    }

    const nodes = matches.get(b.id);
    const linkedActual = nodes
      ? r2(nodes.reduce((sum, n) => sum + nodeActual(n), 0))
      : undefined;
    let actual: number | null;
    let computed: "levy" | "outreach" | "payroll_gross" | undefined;
    let qbActual: number | undefined;
    if (b.computed === "payroll_gross") {
      // Still claims its QuickBooks account (so it isn't listed as "not on
      // the sheet"), but no cross-check: QuickBooks also carries employer
      // taxes there, which the sheet's salary number leaves out.
      actual = grossPay;
      computed = b.computed;
    } else if (b.computed) {
      actual = b.computed === "levy" ? levy : outreach;
      computed = b.computed;
      qbActual = linkedActual;
    } else {
      actual = linkedActual ?? null;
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

  // Expense accounts in QuickBooks that nothing on the sheet claimed. A
  // matched node covers its whole subtree (its remainder actual includes the
  // unmatched children); an unmatched node with matched descendants is walked
  // into so only the leftover pieces are reported.
  const unmatched: { label: string; amount: number }[] = [];
  const hasMatchedDescendant = (n: PlNode): boolean =>
    n.children.some((c) => matchedNodes.has(c) || hasMatchedDescendant(c));
  const walk = (nodes: PlNode[]) => {
    for (const n of nodes) {
      if (matchedNodes.has(n)) continue;
      if (hasMatchedDescendant(n)) {
        walk(n.children);
      } else if (n.amount !== 0) {
        unmatched.push({ label: n.label, amount: n.amount });
      } else {
        walk(n.children);
      }
    }
  };
  walk(roots);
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
