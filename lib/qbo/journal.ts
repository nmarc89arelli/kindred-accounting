import "server-only";
import { qboQuery, qboUpdate } from "@/lib/qbo/api";
import type { JournalLine } from "@/lib/payroll";

type Account = {
  Id: string;
  Name: string;
  FullyQualifiedName: string;
  AccountType: string;
  Active: boolean;
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9:]+/g, "");

// Resolve each journal line's account by fully qualified name (exact,
// normalized), falling back to a unique bare-name match.
export async function resolveAccounts(
  names: string[]
): Promise<Map<string, { id: string; name: string }>> {
  const accounts = await qboQuery<Account>(
    "select Id, Name, FullyQualifiedName, AccountType, Active from Account maxresults 1000"
  );
  const active = accounts.filter((a) => a.Active !== false);
  const out = new Map<string, { id: string; name: string }>();
  const missing: string[] = [];

  for (const wanted of names) {
    const key = norm(wanted);
    const exact = active.find((a) => norm(a.FullyQualifiedName) === key);
    if (exact) {
      out.set(wanted, { id: exact.Id, name: exact.FullyQualifiedName });
      continue;
    }
    const bare = active.filter(
      (a) => norm(a.Name) === key || norm(a.FullyQualifiedName).endsWith(":" + key)
    );
    if (bare.length === 1) {
      out.set(wanted, { id: bare[0].Id, name: bare[0].FullyQualifiedName });
      continue;
    }
    missing.push(wanted);
  }

  if (missing.length > 0) {
    throw new Error(
      `These accounts weren't found in QuickBooks: ${missing.join("; ")}. ` +
        `Fix the names under Payroll → Accounts to match the chart of accounts exactly.`
    );
  }
  return out;
}

export async function postJournalEntry(
  txnDate: string,
  lines: JournalLine[],
  privateNote: string
): Promise<string> {
  const resolved = await resolveAccounts([...new Set(lines.map((l) => l.account))]);

  const body = {
    TxnDate: txnDate,
    PrivateNote: privateNote.slice(0, 4000),
    Line: lines.map((l, i) => ({
      Id: String(i + 1),
      DetailType: "JournalEntryLineDetail",
      Amount: l.amount,
      Description: l.description,
      JournalEntryLineDetail: {
        PostingType: l.type,
        AccountRef: { value: resolved.get(l.account)!.id },
      },
    })),
  };

  const created = (await qboUpdate("JournalEntry", body)) as { Id: string };
  return created.Id;
}
