import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import { BoardReport } from "@/components/board-report";
import { BoardNumbers } from "@/components/board-numbers";
import { MonthlyNumbers } from "@/components/monthly-numbers";
import type { MonthlyTotals } from "@/lib/monthlynumbers";
import { SaveToDriveButton } from "./save-to-drive-button";
import type { Report } from "@/lib/reports";
import type { BoardTotals } from "@/lib/qbo/boardnumbers";

export const dynamic = "force-dynamic";

function priorPeriod(period: string): string {
  const [y, m] = period.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

export default async function ReportDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSession();
  if (!session) redirect("/denied");
  const { id } = await params;

  const supabase = await createClient();
  const { data } = await supabase
    .from("reports")
    .select("id, type, period, totals, tx_count, generated_at")
    .eq("id", id)
    .maybeSingle();
  if (!data) notFound();
  const report = data as Pick<
    Report,
    "id" | "type" | "period" | "totals" | "tx_count" | "generated_at"
  >;

  if (report.type === "monthly_numbers") {
    return (
      <section className="panel">
        <MonthlyNumbers
          period={report.period}
          totals={report.totals as unknown as MonthlyTotals}
          generatedAt={report.generated_at}
          showFlags={session.role === "admin" || session.role === "exec"}
        />
        <p style={{ marginTop: 18 }}>
          <a className="btn" href={`/api/reports/${report.id}/overview`}>
            Download Excel
          </a>
        </p>
      </section>
    );
  }

  if (report.type === "board_numbers") {
    const { data: prior } = await supabase
      .from("reports")
      .select("period, totals")
      .eq("type", "board_numbers")
      .eq("period", priorPeriod(report.period))
      .maybeSingle();

    return (
      <section className="panel">
        <BoardNumbers
          period={report.period}
          totals={report.totals as unknown as BoardTotals}
          generatedAt={report.generated_at}
          prior={(prior?.totals as unknown as BoardTotals) ?? null}
          priorPeriod={prior ? prior.period : undefined}
        />
        <p style={{ marginTop: 18 }}>
          <a className="btn" href={`/api/reports/${report.id}/overview`}>
            Download Excel
          </a>
        </p>
      </section>
    );
  }

  // Prior Drive save (if any) so the link shows on reload. Admin/exec only.
  let initialSaved: { webViewLink: string; folder: string } | null = null;
  if (session.role === "admin" || session.role === "exec") {
    const { data: driveRow } = await supabase
      .from("report_drive_files")
      .select("web_view_link")
      .eq("report_id", report.id)
      .maybeSingle();
    if (driveRow?.web_view_link) {
      const [y] = report.period.split("-");
      const d = new Date(Date.UTC(Number(y), Number(report.period.split("-")[1]) - 1, 1));
      const monthFolder = d.toLocaleDateString("en-US", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      });
      initialSaved = {
        webViewLink: driveRow.web_view_link as string,
        folder: `Kindred Finance / ${y} / ${monthFolder}`,
      };
    }
  }

  return (
    <section className="panel">
      <BoardReport
        period={report.period}
        totals={report.totals}
        generatedAt={report.generated_at}
        txCount={report.tx_count}
      />
      <p style={{ marginTop: 18 }}>
        <a className="btn" href={`/api/reports/${report.id}/overview`}>
          Download Excel (overview)
        </a>{" "}
        {(session.role === "admin" || session.role === "exec") && (
          <a className="btn ghost" href={`/api/reports/${report.id}/workbook`}>
            Download Excel (full, donor detail)
          </a>
        )}
      </p>
      {(session.role === "admin" || session.role === "exec") && (
        <p style={{ marginTop: 10 }}>
          <SaveToDriveButton reportId={report.id} initialSaved={initialSaved} />
        </p>
      )}
    </section>
  );
}
