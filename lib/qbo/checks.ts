import "server-only";
import { qboQuery, qboRead, qboUpdate } from "@/lib/qbo/api";
import type { Option } from "@/lib/qbo/uncats";

type Account = {
  Id: string;
  Name: string;
  FullyQualifiedName: string;
  AccountType?: string;
};

// Reimbursement checks are only written from these two checking accounts,
// listed in this order so Club Checking is the default.
const CHECK_ACCOUNTS = ["(2411)", "(4135)"];

export async function bankAccounts(): Promise<Option[]> {
  const accounts = await qboQuery<Account>(
    `select Id, Name, FullyQualifiedName from Account where AccountType = 'Bank' and Active = true orderby FullyQualifiedName`
  );
  return CHECK_ACCOUNTS.flatMap((suffix) => {
    const a = accounts.find((x) => x.FullyQualifiedName.includes(suffix));
    return a ? [{ id: a.Id, name: a.FullyQualifiedName }] : [];
  });
}

// Each line carries a tag with the intranet submission id, so a combined
// check (several receipts paid with one physical check) can find the line
// that belongs to a given reimbursement.
export function lineTag(sourceId: number): string {
  return `[R${sourceId}]`;
}

type ExpenseLine = {
  Id?: string;
  Amount?: number;
  Description?: string;
  DetailType: string;
  AccountBasedExpenseLineDetail?: {
    AccountRef: { value: string; name?: string };
    ClassRef?: { value: string; name?: string };
  };
};

function buildLine(args: {
  sourceId: number;
  amount: number;
  payeeName: string;
  memo: string;
  categoryId: string;
  categoryName: string;
  classId?: string;
  className?: string;
}): ExpenseLine {
  return {
    Amount: args.amount,
    DetailType: "AccountBasedExpenseLineDetail",
    Description: `Reimbursement ${lineTag(args.sourceId)} ${args.payeeName}: ${args.memo}`.slice(0, 990),
    AccountBasedExpenseLineDetail: {
      AccountRef: { value: args.categoryId, name: args.categoryName },
      ...(args.classId ? { ClassRef: { value: args.classId, name: args.className } } : {}),
    },
  };
}

export async function createReimbursementCheck(args: {
  sourceId: number;
  bankAccountId: string;
  bankAccountName: string;
  checkNumber: string;
  amount: number;
  payeeName: string;
  memo: string;
  categoryId: string;
  categoryName: string;
  classId?: string;
  className?: string;
  date: string; // yyyy-mm-dd
}): Promise<string> {
  const body: Record<string, unknown> = {
    PaymentType: "Check",
    DocNumber: args.checkNumber,
    TxnDate: args.date,
    AccountRef: { value: args.bankAccountId, name: args.bankAccountName },
    PrivateNote: `Reimbursement: ${args.payeeName}`.slice(0, 990),
    Line: [buildLine(args)],
  };

  const created = (await qboUpdate("Purchase", body)) as { Id: string };
  return created.Id;
}

// Adds another receipt to a check this app already recorded (same payee,
// same physical check). QuickBooks recomputes the check total from its
// lines, so the one check matches the single bank transaction when it clears.
export async function appendReimbursementLine(args: {
  qboId: string;
  existingSourceId: number; // a reimbursement already on this check
  sourceId: number;
  amount: number;
  payeeName: string;
  memo: string;
  categoryId: string;
  categoryName: string;
  classId?: string;
  className?: string;
}): Promise<number> {
  const p = await qboRead<{ Line: ExpenseLine[]; TotalAmt?: number } & Record<string, unknown>>(
    "Purchase",
    args.qboId
  );
  const tag = lineTag(args.sourceId);
  if (p.Line.some((l) => l.Description?.includes(tag))) {
    throw new Error("This receipt is already on that check in QuickBooks.");
  }
  // Checks recorded before combining existed have one untagged line; tag it
  // so that receipt can still be edited on its own later.
  const expense = p.Line.filter((l) => l.DetailType === "AccountBasedExpenseLineDetail");
  if (expense.length === 1 && !/\[R\d+\]/.test(expense[0].Description ?? "")) {
    expense[0].Description = `${lineTag(args.existingSourceId)} ${expense[0].Description ?? ""}`.slice(0, 990);
  }
  p.Line = [...p.Line, buildLine(args)];
  delete p.TotalAmt;
  const updated = (await qboUpdate("Purchase", p)) as { TotalAmt: number };
  return Number(updated.TotalAmt);
}

// Edits a reimbursement check this app recorded: bank account, check number,
// and the category / class on this reimbursement's line. On a combined check
// the bank account and check number apply to the whole check. Full update with the current
// SyncToken; every other field is left as QuickBooks has it.
export async function updateReimbursementCheck(args: {
  qboId: string;
  sourceId: number;
  bankAccountId: string;
  bankAccountName: string;
  checkNumber: string;
  categoryId: string;
  categoryName: string;
  classId?: string;
  className?: string;
}): Promise<void> {
  const p = await qboRead<{ Line: ExpenseLine[] } & Record<string, unknown>>("Purchase", args.qboId);
  const lines = p.Line.filter(
    (l) => l.DetailType === "AccountBasedExpenseLineDetail" && l.AccountBasedExpenseLineDetail
  );
  // A combined check has one tagged line per receipt; an older single
  // receipt check has exactly one untagged line.
  const tagged = lines.filter((l) => l.Description?.includes(lineTag(args.sourceId)));
  const target = tagged.length === 1 ? tagged[0] : lines.length === 1 ? lines[0] : null;
  if (!target) {
    throw new Error("This check has been split or changed in QuickBooks. Edit it there instead.");
  }
  const det = target.AccountBasedExpenseLineDetail!;
  det.AccountRef = { value: args.categoryId, name: args.categoryName };
  if (args.classId) det.ClassRef = { value: args.classId, name: args.className };
  else delete det.ClassRef;
  p.AccountRef = { value: args.bankAccountId, name: args.bankAccountName };
  p.DocNumber = args.checkNumber;
  await qboUpdate("Purchase", p);
}
