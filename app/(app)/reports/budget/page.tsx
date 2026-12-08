import { redirect } from "next/navigation";
import { getSession } from "@/lib/roles";
import { fetchBudgetLines } from "@/lib/monthlynumbers";
import { BudgetEditor } from "./budget-editor";

export const dynamic = "force-dynamic";

function currentYearET(): number {
  return Number(
    new Date()
      .toLocaleDateString("en-US", { timeZone: "America/New_York", year: "numeric" })
  );
}

export default async function BudgetPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  const session = await getSession();
  if (!session) redirect("/denied");
  if (session.role === "board") redirect("/reports");

  const { year: yearParam } = await searchParams;
  const year = /^\d{4}$/.test(yearParam ?? "") ? Number(yearParam) : currentYearET();
  const lines = await fetchBudgetLines(year);

  return (
    <section className="panel">
      <h1>Budget · {year}</h1>
      <p className="sub">
        The yearly budget behind the monthly numbers sheet. Each line&apos;s
        actual comes from the QuickBooks account with the same name; use the
        QuickBooks account field when the names differ. The two KIND lines are
        calculated from the prior month&apos;s giving, not from QuickBooks.
      </p>
      <BudgetEditor year={year} lines={lines} />
    </section>
  );
}
