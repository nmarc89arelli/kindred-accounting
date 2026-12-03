import { NextResponse } from "next/server";
import { getSession } from "@/lib/roles";
import { fetchReportById, fetchReportRows, monthLabel } from "@/lib/reports";
import { buildExecWorkbook } from "@/lib/workbook";
import { saveReportToFinance } from "@/lib/google/drive";
import { GoogleDisconnectedError } from "@/lib/google/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import type { GivingRow } from "@/lib/tithely";

// POST: build the full donor-detail workbook for a giving report and save it
// as a native Google Sheet into Kindred Finance -> {Year} -> {Month Year}.
// Admin/exec only. The month is the period the report COVERS, not today.
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session || (session.role !== "admin" && session.role !== "exec")) {
    return NextResponse.json({ error: "Not authorized" }, { status: 403 });
  }

  const parentFolderId = process.env.GOOGLE_FINANCE_FOLDER_ID;
  if (!parentFolderId) {
    return NextResponse.json(
      { error: "Kindred Finance folder is not configured (GOOGLE_FINANCE_FOLDER_ID)." },
      { status: 500 }
    );
  }

  const { id } = await params;
  const report = await fetchReportById(id);
  if (!report) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (report.type !== "giving") {
    return NextResponse.json(
      { error: "Only giving reports can be saved to Drive here." },
      { status: 400 }
    );
  }

  // period is "YYYY-MM"; derive year + "Month YYYY" folder from it.
  const [year] = report.period.split("-");
  const monthFolder = monthLabel(report.period); // e.g. "November 2026"
  const fileName = `Church_${monthFolder.replace(
    " ",
    "_"
  )}_-_Legacy_Builders_Tithes_and_Offerings`;

  try {
    const rows = (await fetchReportRows(id)) as GivingRow[];
    const xlsx = await buildExecWorkbook(report.period, rows, report.totals);

    const saved = await saveReportToFinance({
      parentFolderId,
      year,
      monthFolder,
      fileName,
      xlsx,
    });

    // Record the save so the report page can show the link on reload.
    const admin = createAdminClient();
    await admin.from("report_drive_files").upsert({
      report_id: id,
      drive_file_id: saved.id,
      web_view_link: saved.webViewLink,
      folder_id: saved.folderId,
      saved_by: session.email,
      saved_at: new Date().toISOString(),
    });

    await audit(session.email, "report.save_to_drive", {
      reportId: id,
      period: report.period,
      driveFileId: saved.id,
    });

    return NextResponse.json({
      ok: true,
      webViewLink: saved.webViewLink,
      folder: `Kindred Finance / ${year} / ${monthFolder}`,
    });
  } catch (err) {
    if (err instanceof GoogleDisconnectedError) {
      return NextResponse.json(
        { error: err.message, reconnect: true },
        { status: 409 }
      );
    }
    const message = err instanceof Error ? err.message : "Save failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
