import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

// What the app has posted from the Uncats page, rebuilt from the audit log
// (latest entry per transaction wins, so edits replace the original post).

export type PostedUncat = {
  txnType: "Purchase" | "Deposit";
  id: string;
  date: string;
  payee: string;
  amount: number;
  bankAccount: string;
  accountId?: string;
  accountName: string;
  classId?: string;
  className?: string;
  isTransfer: boolean;
  lineIds?: string[];
  postedAt: string;
  postedBy: string;
};

const ACTIONS = ["uncat.categorize", "uncat.transfer", "uncat.recategorize"];

export async function recentPosts(days = 45): Promise<PostedUncat[]> {
  const admin = createAdminClient();
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  const { data, error } = await admin
    .from("audit_log")
    .select("at, actor_email, action, detail")
    .in("action", ACTIONS)
    .gte("at", since)
    .order("at", { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);

  const seen = new Set<string>();
  const out: PostedUncat[] = [];
  for (const row of data ?? []) {
    const d = row.detail as Record<string, unknown>;
    const txnType = d.txnType as "Purchase" | "Deposit";
    const id = String(d.qbo_id ?? "");
    if (!id || (txnType !== "Purchase" && txnType !== "Deposit")) continue;
    const key = `${txnType}-${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      txnType,
      id,
      date: String(d.date ?? ""),
      payee: String(d.payee ?? ""),
      amount: Number(d.amount ?? 0),
      bankAccount: String(d.bank_account ?? ""),
      accountId: (d.account_id as string) ?? undefined,
      accountName: String(d.account ?? ""),
      classId: (d.class_id as string) ?? undefined,
      className: (d.class as string) ?? undefined,
      isTransfer: d.is_transfer === true || row.action === "uncat.transfer",
      lineIds: Array.isArray(d.line_ids) ? (d.line_ids as string[]) : undefined,
      postedAt: row.at as string,
      postedBy: row.actor_email as string,
    });
  }
  // Newest transaction first (dates are QBO's YYYY-MM-DD, so they sort as
  // text); same-day rows fall back to most recently posted.
  out.sort(
    (a, b) => b.date.localeCompare(a.date) || b.postedAt.localeCompare(a.postedAt),
  );
  return out;
}
