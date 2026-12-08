"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";

async function requireStaff() {
  const session = await getSession();
  if (!session || (session.role !== "admin" && session.role !== "exec")) {
    throw new Error("Not authorized");
  }
  return session;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export async function saveBudgetLine(input: {
  id: string;
  label: string;
  amount: number;
  qbo_account: string | null;
}): Promise<{ error?: string }> {
  const session = await requireStaff();
  const label = input.label.trim().slice(0, 120);
  if (!label) return { error: "The line needs a name." };
  if (!Number.isFinite(input.amount)) return { error: "Bad amount." };
  const admin = createAdminClient();
  const { error } = await admin
    .from("budget_lines")
    .update({
      label,
      amount: r2(input.amount),
      qbo_account: input.qbo_account?.trim() || null,
    })
    .eq("id", input.id);
  if (error) return { error: error.message };
  await audit(session.email, "budget.update", { id: input.id, label });
  revalidatePath("/reports/budget");
  return {};
}

export async function addBudgetLine(input: {
  year: number;
  section: string;
  label: string;
  amount: number;
}): Promise<{ error?: string }> {
  const session = await requireStaff();
  const section = input.section.trim().slice(0, 120);
  const label = input.label.trim().slice(0, 120);
  if (!section || !label) return { error: "Section and line name are both needed." };
  if (!Number.isFinite(input.amount)) return { error: "Bad amount." };

  const admin = createAdminClient();
  // Place after existing lines in the section; new sections go last.
  const { data: existing } = await admin
    .from("budget_lines")
    .select("section, section_sort, sort")
    .eq("year", input.year);
  const inSection = (existing ?? []).filter((l) => l.section === section);
  const section_sort = inSection[0]?.section_sort ??
    Math.max(0, ...(existing ?? []).map((l) => l.section_sort)) + 10;
  const sort = Math.max(0, ...inSection.map((l) => l.sort)) + 10;

  const { error } = await admin.from("budget_lines").insert({
    year: input.year,
    section,
    section_sort,
    label,
    amount: r2(input.amount),
    sort,
  });
  if (error) return { error: error.message };
  await audit(session.email, "budget.add", { year: input.year, section, label });
  revalidatePath("/reports/budget");
  return {};
}

export async function deleteBudgetLine(id: string): Promise<{ error?: string }> {
  const session = await requireStaff();
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("budget_lines")
    .delete()
    .eq("id", id)
    .select("label, year")
    .single();
  if (error) return { error: error.message };
  await audit(session.email, "budget.delete", { id, label: data.label, year: data.year });
  revalidatePath("/reports/budget");
  return {};
}

export async function copyBudgetYear(
  fromYear: number,
  toYear: number
): Promise<{ error?: string }> {
  const session = await requireStaff();
  const admin = createAdminClient();
  const { count } = await admin
    .from("budget_lines")
    .select("id", { count: "exact", head: true })
    .eq("year", toYear);
  if ((count ?? 0) > 0) return { error: `${toYear} already has budget lines.` };

  const { data: lines, error } = await admin
    .from("budget_lines")
    .select("section, section_sort, label, amount, qbo_account, computed, sort")
    .eq("year", fromYear);
  if (error) return { error: error.message };
  if (!lines || lines.length === 0) return { error: `No ${fromYear} budget to copy.` };

  const { error: insErr } = await admin
    .from("budget_lines")
    .insert(lines.map((l) => ({ ...l, year: toYear })));
  if (insErr) return { error: insErr.message };
  await audit(session.email, "budget.copy_year", { fromYear, toYear, lines: lines.length });
  revalidatePath("/reports/budget");
  return {};
}
