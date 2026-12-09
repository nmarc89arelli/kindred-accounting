"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/roles";
import { categorize, recategorize } from "@/lib/qbo/uncats";
import { QboDisconnectedError } from "@/lib/qbo/auth";
import { QboApiError } from "@/lib/qbo/api";
import { audit } from "@/lib/audit";

type PostInput = {
  txnType: "Purchase" | "Deposit";
  id: string;
  accountId: string;
  accountName: string;
  classId?: string;
  className?: string;
  payee: string;
  amount: number;
  date: string;
  bankAccount: string;
  isTransfer?: boolean;
};

async function requireStaff() {
  const session = await getSession();
  if (!session || (session.role !== "admin" && session.role !== "exec")) return null;
  return session;
}

function qboError(e: unknown): string {
  if (e instanceof QboDisconnectedError) return e.message;
  if (e instanceof QboApiError) {
    return `QuickBooks rejected the update (${e.status}). It may have been changed in QuickBooks since this list loaded; refresh and retry.`;
  }
  return (e as Error).message;
}

function auditDetail(input: PostInput, lineIds: string[]) {
  return {
    txnType: input.txnType,
    qbo_id: input.id,
    payee: input.payee,
    amount: input.amount,
    date: input.date,
    bank_account: input.bankAccount,
    account: input.accountName,
    account_id: input.accountId,
    class: input.className ?? null,
    class_id: input.classId ?? null,
    is_transfer: !!input.isTransfer,
    line_ids: lineIds,
  };
}

export async function postCategorization(input: PostInput): Promise<{ error?: string }> {
  const session = await requireStaff();
  if (!session) return { error: "Not authorized" };
  if (!input.accountId || !input.accountName) return { error: "Pick a category first." };

  let lineIds: string[];
  try {
    lineIds = await categorize(input);
  } catch (e) {
    return { error: qboError(e) };
  }

  await audit(
    session.email,
    input.isTransfer ? "uncat.transfer" : "uncat.categorize",
    auditDetail(input, lineIds)
  );
  revalidatePath("/uncats");
  return {};
}

export async function editCategorization(
  input: PostInput & {
    lineIds?: string[];
    prevAccountId?: string;
    prevAccountName?: string;
  }
): Promise<{ error?: string; by?: string }> {
  const session = await requireStaff();
  if (!session) return { error: "Not authorized" };
  if (!input.accountId || !input.accountName) return { error: "Pick a category first." };

  let lineIds: string[];
  try {
    lineIds = await recategorize(input);
  } catch (e) {
    return { error: qboError(e) };
  }

  await audit(session.email, "uncat.recategorize", {
    ...auditDetail(input, lineIds),
    previous_account: input.prevAccountName ?? null,
  });
  revalidatePath("/uncats");
  return { by: session.email };
}
