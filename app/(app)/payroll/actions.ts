"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import type { PayrollMapping, PayrollParse } from "@/lib/payroll";

async function requireStaff() {
  const session = await getSession();
  if (!session || (session.role !== "admin" && session.role !== "exec")) {
    throw new Error("Not authorized");
  }
  return session;
}

export type PayrollPreview = {
  parse: PayrollParse;
  lines: { account: string; type: string; amount: number; description: string }[];
  alreadyPosted: boolean;
};

export async function parsePayroll(
  formData: FormData
): Promise<{ error?: string; preview?: PayrollPreview }> {
  await requireStaff();

  const file = formData.get("pdf");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Attach the payroll details PDF." };
  }
  if (file.size > 5 * 1024 * 1024) {
    return { error: "That PDF is over 5 MB. Export the standard payroll details report." };
  }

  try {
    const { parsePayrollPdf, fetchPayrollMapping, buildJournalLines } = await import(
      "@/lib/payroll"
    );
    const parse = await parsePayrollPdf(Buffer.from(await file.arrayBuffer()));
    const mapping = await fetchPayrollMapping();
    const lines = buildJournalLines(parse, mapping);

    const admin = createAdminClient();
    const { data: dup } = await admin
      .from("payroll_runs")
      .select("id")
      .eq("pay_date", parse.payDate)
      .maybeSingle();

    return { preview: { parse, lines, alreadyPosted: !!dup } };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function postPayroll(
  previewJson: string
): Promise<{ error?: string; journalId?: string }> {
  const session = await requireStaff();

  let preview: PayrollPreview;
  try {
    preview = JSON.parse(previewJson);
  } catch {
    return { error: "Bad preview payload. Upload the PDF again." };
  }
  const { parse } = preview;
  if (!parse?.payDate || !parse.checks?.length) {
    return { error: "Bad preview payload. Upload the PDF again." };
  }

  const admin = createAdminClient();
  const { data: dup } = await admin
    .from("payroll_runs")
    .select("id")
    .eq("pay_date", parse.payDate)
    .maybeSingle();
  if (dup) {
    return {
      error: `A journal entry for pay date ${parse.payDate} was already posted from here. Delete that run's journal entry in QuickBooks first if you need to redo it.`,
    };
  }

  try {
    // Rebuild the journal server-side from the parsed checks; the preview's
    // line amounts are never trusted directly.
    const { buildJournalLines, fetchPayrollMapping } = await import("@/lib/payroll");
    const { postJournalEntry } = await import("@/lib/qbo/journal");
    const mapping = await fetchPayrollMapping();
    const lines = buildJournalLines(parse, mapping);
    const journalId = await postJournalEntry(
      parse.payDate,
      lines,
      `Kindred Accounting payroll · ${parse.checks.length} checks · posted by ${session.email}`
    );

    const period = `${parse.payDate.slice(0, 7)}-01`;
    await admin.from("payroll_runs").insert({
      pay_date: parse.payDate,
      period,
      totals: { parse, lines },
      qbo_journal_id: journalId,
      created_by: session.email,
    });
    await audit(session.email, "payroll.post", {
      pay_date: parse.payDate,
      journal_id: journalId,
      employer_cost: parse.totals.employerCost,
      checks: parse.checks.length,
    });

    revalidatePath("/payroll");
    return { journalId };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

// For a run that is already in QuickBooks (entered by hand or by the old
// bookkeeper): save it to Posted runs without creating a journal entry, so
// the duplicate guard covers it and posting again stays blocked.
export async function recordPayrollWithoutPosting(
  previewJson: string,
  existingJournalRef: string
): Promise<{ error?: string }> {
  const session = await requireStaff();

  let preview: PayrollPreview;
  try {
    preview = JSON.parse(previewJson);
  } catch {
    return { error: "Bad preview payload. Upload the PDF again." };
  }
  const { parse } = preview;
  if (!parse?.payDate || !parse.checks?.length) {
    return { error: "Bad preview payload. Upload the PDF again." };
  }

  const ref = existingJournalRef.trim();
  if (ref && !/^[A-Za-z0-9-]{1,40}$/.test(ref)) {
    return { error: "The QuickBooks journal number can only have letters, digits and dashes." };
  }

  const admin = createAdminClient();
  const { data: dup } = await admin
    .from("payroll_runs")
    .select("id")
    .eq("pay_date", parse.payDate)
    .maybeSingle();
  if (dup) {
    return { error: `Pay date ${parse.payDate} is already in Posted runs.` };
  }

  try {
    const { buildJournalLines, fetchPayrollMapping } = await import("@/lib/payroll");
    const mapping = await fetchPayrollMapping();
    const lines = buildJournalLines(parse, mapping);

    const period = `${parse.payDate.slice(0, 7)}-01`;
    const { error } = await admin.from("payroll_runs").insert({
      pay_date: parse.payDate,
      period,
      totals: { parse, lines, recordedOnly: true },
      qbo_journal_id: ref || null,
      created_by: session.email,
    });
    if (error) return { error: error.message };

    await audit(session.email, "payroll.record_only", {
      pay_date: parse.payDate,
      existing_journal: ref || null,
      employer_cost: parse.totals.employerCost,
      checks: parse.checks.length,
    });

    revalidatePath("/payroll");
    return {};
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function savePayrollMapping(
  mapping: PayrollMapping
): Promise<{ error?: string }> {
  const session = await requireStaff();
  for (const [k, v] of Object.entries(mapping)) {
    if (typeof v !== "string" || !v.trim()) {
      return { error: `The ${k} account can't be empty.` };
    }
    mapping[k as keyof PayrollMapping] = v.trim().slice(0, 200);
  }
  const admin = createAdminClient();
  const { error } = await admin
    .from("payroll_settings")
    .update({ mapping, updated_at: new Date().toISOString() })
    .eq("id", true);
  if (error) return { error: error.message };
  await audit(session.email, "payroll.mapping_update", {});
  revalidatePath("/payroll");
  return {};
}
