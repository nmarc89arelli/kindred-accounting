"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  appendReimbursementLine,
  createReimbursementCheck,
  updateReimbursementCheck,
} from "@/lib/qbo/checks";
import { QboDisconnectedError } from "@/lib/qbo/auth";
import { QboApiError } from "@/lib/qbo/api";
import { audit } from "@/lib/audit";

async function requireStaff() {
  const session = await getSession();
  if (!session || (session.role !== "admin" && session.role !== "exec")) {
    throw new Error("Not authorized");
  }
  return session;
}

export async function confirmReimbursement(input: {
  id: string;
  checkNumber: string;
  bankAccountId: string;
  bankAccountName: string;
  categoryId: string;
  categoryName: string;
  classId?: string;
  className?: string;
}): Promise<{ error?: string; combinedTotal?: number }> {
  const session = await requireStaff();

  const checkNumber = input.checkNumber.trim();
  if (!/^\d{1,8}$/.test(checkNumber)) {
    return { error: "Enter the check number (digits only)." };
  }
  if (!input.categoryId) return { error: "Pick a category." };
  if (!input.bankAccountId) return { error: "Pick the bank account." };

  const admin = createAdminClient();
  const { data: row, error: readError } = await admin
    .from("reimbursements")
    .select("*")
    .eq("id", input.id)
    .single();
  if (readError || !row) return { error: "Submission not found." };
  if (row.status !== "submitted") {
    return { error: "This one has already been confirmed." };
  }

  // Same check number on the same bank account already recorded? Then this
  // receipt was paid with that same physical check: add it as another line
  // so QuickBooks holds one check for the full amount the bank will show.
  const { data: sameNumber } = await admin
    .from("reimbursements")
    .select("source_id, name, email, confirmed_at, qbo_purchase_id")
    .eq("status", "check_written")
    .eq("check_number", checkNumber)
    .eq("bank_account_name", input.bankAccountName)
    .not("qbo_purchase_id", "is", null)
    .order("confirmed_at", { ascending: true });
  const existing = sameNumber?.[0];
  if (existing) {
    if (existing.email.toLowerCase() !== row.email.toLowerCase()) {
      return {
        error: `Check ${checkNumber} on ${input.bankAccountName} was already recorded for ${existing.name}. Double-check the number.`,
      };
    }
    const ageDays = (Date.now() - new Date(existing.confirmed_at).getTime()) / 86_400_000;
    if (ageDays > 14) {
      return {
        error: `Check ${checkNumber} was already recorded for ${existing.name} more than two weeks ago and may have cleared. Use a new check number, or add this receipt to that check in QuickBooks.`,
      };
    }

    let total: number;
    try {
      total = await appendReimbursementLine({
        qboId: existing.qbo_purchase_id,
        existingSourceId: existing.source_id,
        sourceId: row.source_id,
        amount: Number(row.amount),
        payeeName: row.name,
        memo: row.description,
        categoryId: input.categoryId,
        categoryName: input.categoryName,
        classId: input.classId,
        className: input.className,
      });
    } catch (e) {
      if (e instanceof QboDisconnectedError) return { error: e.message };
      if (e instanceof QboApiError) {
        return { error: `QuickBooks rejected adding this to check ${checkNumber} (${e.status}): ${e.message}` };
      }
      return { error: (e as Error).message };
    }

    const { error: updateError } = await admin
      .from("reimbursements")
      .update({
        status: "check_written",
        check_number: checkNumber,
        category_name: input.categoryName,
        class_name: input.className ?? null,
        bank_account_name: input.bankAccountName,
        qbo_purchase_id: existing.qbo_purchase_id,
        confirmed_by: session.email,
        confirmed_at: new Date().toISOString(),
      })
      .eq("id", input.id);
    if (updateError) {
      return {
        error: `Added to check ${checkNumber} in QuickBooks (id ${existing.qbo_purchase_id}) but the app couldn't update its own record: ${updateError.message}. Refresh before retrying.`,
      };
    }

    await audit(session.email, "reimbursement.check_combined", {
      source_id: row.source_id,
      payee: row.name,
      amount: row.amount,
      check_number: checkNumber,
      check_total: total,
      category: input.categoryName,
      class: input.className ?? null,
      qbo_purchase_id: existing.qbo_purchase_id,
    });

    revalidatePath("/reimbursements");
    revalidatePath("/");
    return { combinedTotal: total };
  }

  const today = new Date(
    new Date().toLocaleString("en-US", { timeZone: "America/New_York" })
  );
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

  let qboId: string;
  try {
    qboId = await createReimbursementCheck({
      sourceId: row.source_id,
      bankAccountId: input.bankAccountId,
      bankAccountName: input.bankAccountName,
      checkNumber,
      amount: Number(row.amount),
      payeeName: row.name,
      memo: row.description,
      categoryId: input.categoryId,
      categoryName: input.categoryName,
      classId: input.classId,
      className: input.className,
      date,
    });
  } catch (e) {
    if (e instanceof QboDisconnectedError) return { error: e.message };
    if (e instanceof QboApiError) {
      return { error: `QuickBooks rejected the check (${e.status}): ${e.message}` };
    }
    return { error: (e as Error).message };
  }

  const { error: updateError } = await admin
    .from("reimbursements")
    .update({
      status: "check_written",
      check_number: checkNumber,
      category_name: input.categoryName,
      class_name: input.className ?? null,
      bank_account_name: input.bankAccountName,
      qbo_purchase_id: qboId,
      confirmed_by: session.email,
      confirmed_at: new Date().toISOString(),
    })
    .eq("id", input.id);
  if (updateError) {
    // The check is in QBO; surface the bookkeeping mismatch loudly.
    return {
      error: `Check recorded in QuickBooks (id ${qboId}) but the app couldn't update its own record: ${updateError.message}. Refresh before retrying, or it will be recorded twice.`,
    };
  }

  await audit(session.email, "reimbursement.check_written", {
    source_id: row.source_id,
    payee: row.name,
    amount: row.amount,
    check_number: checkNumber,
    category: input.categoryName,
    class: input.className ?? null,
    qbo_purchase_id: qboId,
  });

  revalidatePath("/reimbursements");
  revalidatePath("/");
  return {};
}

export async function voidReimbursement(
  id: string
): Promise<{ error?: string }> {
  const session = await requireStaff();
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("reimbursements")
    .update({ status: "void", confirmed_by: session.email, confirmed_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "submitted")
    .select("source_id, name, amount")
    .single();
  if (error || !data) return { error: "Couldn't void (already confirmed?)." };
  await audit(session.email, "reimbursement.void", {
    source_id: data.source_id,
    payee: data.name,
    amount: data.amount,
  });
  revalidatePath("/reimbursements");
  return {};
}

export async function editReimbursement(input: {
  id: string;
  checkNumber: string;
  bankAccountId: string;
  bankAccountName: string;
  categoryId: string;
  categoryName: string;
  classId?: string;
  className?: string;
}): Promise<{ error?: string }> {
  const session = await requireStaff();

  const checkNumber = input.checkNumber.trim();
  if (!/^\d{1,8}$/.test(checkNumber)) {
    return { error: "Enter the check number (digits only)." };
  }
  if (!input.categoryId) return { error: "Pick a category." };
  if (!input.bankAccountId) return { error: "Pick the bank account." };

  const admin = createAdminClient();
  const { data: row, error: readError } = await admin
    .from("reimbursements")
    .select("*")
    .eq("id", input.id)
    .single();
  if (readError || !row) return { error: "Submission not found." };
  if (row.status !== "check_written" || !row.qbo_purchase_id) {
    return { error: "Only checks recorded in QuickBooks can be edited." };
  }

  try {
    await updateReimbursementCheck({
      qboId: row.qbo_purchase_id,
      sourceId: row.source_id,
      bankAccountId: input.bankAccountId,
      bankAccountName: input.bankAccountName,
      checkNumber,
      categoryId: input.categoryId,
      categoryName: input.categoryName,
      classId: input.classId,
      className: input.className,
    });
  } catch (e) {
    if (e instanceof QboDisconnectedError) return { error: e.message };
    if (e instanceof QboApiError) {
      return { error: `QuickBooks rejected the edit (${e.status}): ${e.message}` };
    }
    return { error: (e as Error).message };
  }

  const { error: updateError } = await admin
    .from("reimbursements")
    .update({
      check_number: checkNumber,
      category_name: input.categoryName,
      class_name: input.className ?? null,
      bank_account_name: input.bankAccountName,
    })
    .eq("id", input.id);
  // On a combined check the number and bank account belong to the whole
  // check, so keep the other receipts on it in step.
  if (!updateError) {
    await admin
      .from("reimbursements")
      .update({ check_number: checkNumber, bank_account_name: input.bankAccountName })
      .eq("qbo_purchase_id", row.qbo_purchase_id)
      .neq("id", input.id);
  }
  if (updateError) {
    return {
      error: `QuickBooks was updated, but the app couldn't save the change to its own record: ${updateError.message}.`,
    };
  }

  await audit(session.email, "reimbursement.edit", {
    source_id: row.source_id,
    payee: row.name,
    amount: row.amount,
    qbo_purchase_id: row.qbo_purchase_id,
    before: {
      check_number: row.check_number,
      category: row.category_name,
      class: row.class_name,
      bank_account: row.bank_account_name,
    },
    after: {
      check_number: checkNumber,
      category: input.categoryName,
      class: input.className ?? null,
      bank_account: input.bankAccountName,
    },
  });

  revalidatePath("/reimbursements");
  return {};
}
