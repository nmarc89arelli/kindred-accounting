import "server-only";
import { getAccessToken, GoogleDisconnectedError } from "@/lib/google/auth";

// Thin Google Drive v3 client over fetch. No googleapis dependency: we only
// need folder resolution and a single multipart upload, and fetch keeps the
// bundle small and the behavior auditable.

const FOLDER_MIME = "application/vnd.google-apps.folder";
const SHEET_MIME = "application/vnd.google-apps.spreadsheet";
const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// Drive supports both My Drive and Shared Drives; these params make every
// call work whether Kindred Finance lives in a Shared Drive or a personal one.
const SHARED_DRIVE_PARAMS = {
  supportsAllDrives: "true",
  includeItemsFromAllDrives: "true",
} as const;

async function driveFetch(
  path: string,
  init: RequestInit & { token: string }
): Promise<Response> {
  const { token, ...rest } = init;
  const res = await fetch(`https://www.googleapis.com/drive/v3${path}`, {
    ...rest,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(rest.headers ?? {}),
    },
    cache: "no-store",
  });
  if (res.status === 401) {
    // Token rejected mid-flight; force reconnect rather than looping.
    throw new GoogleDisconnectedError(
      "Google rejected the access token. Reconnect in Settings."
    );
  }
  return res;
}

function escapeQueryValue(v: string): string {
  // Drive query strings are single-quoted; escape backslashes and quotes.
  return v.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

/**
 * Find a direct child folder by exact name under parentId, or create it.
 * Returns the folder's Drive ID. Races are tolerated: if two calls create the
 * same folder concurrently, a later lookup simply picks the first match.
 */
export async function getOrCreateFolder(
  parentId: string,
  name: string,
  token: string
): Promise<string> {
  const q = [
    `name = '${escapeQueryValue(name)}'`,
    `'${escapeQueryValue(parentId)}' in parents`,
    `mimeType = '${FOLDER_MIME}'`,
    "trashed = false",
  ].join(" and ");

  const search = new URLSearchParams({
    q,
    fields: "files(id,name)",
    pageSize: "1",
    ...SHARED_DRIVE_PARAMS,
    corpora: "allDrives",
  });

  const found = await driveFetch(`/files?${search.toString()}`, {
    method: "GET",
    token,
  });
  if (found.ok) {
    const body = (await found.json()) as { files?: { id: string }[] };
    if (body.files && body.files[0]) return body.files[0].id;
  } else {
    throw new Error(
      `Drive folder lookup failed (${found.status}): ${await found.text()}`
    );
  }

  const create = await driveFetch(`/files?${new URLSearchParams(SHARED_DRIVE_PARAMS)}`, {
    method: "POST",
    token,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      mimeType: FOLDER_MIME,
      parents: [parentId],
    }),
  });
  if (!create.ok) {
    throw new Error(
      `Drive folder create failed (${create.status}): ${await create.text()}`
    );
  }
  const created = (await create.json()) as { id: string };
  return created.id;
}

/**
 * Upload an .xlsx buffer as a NATIVE Google Sheet into folderId. If a file of
 * the same name already exists in the folder, its contents are replaced (a new
 * version) so re-running "Save to Drive" for a month doesn't pile up duplicates.
 * Returns the file's id and webViewLink.
 */
export async function uploadXlsxAsSheet(args: {
  folderId: string;
  name: string;
  xlsx: Buffer;
  token: string;
}): Promise<{ id: string; webViewLink: string }> {
  const { folderId, name, xlsx, token } = args;

  // Look for an existing sheet of this name to update in place.
  const q = [
    `name = '${escapeQueryValue(name)}'`,
    `'${escapeQueryValue(folderId)}' in parents`,
    "trashed = false",
  ].join(" and ");
  const search = new URLSearchParams({
    q,
    fields: "files(id)",
    pageSize: "1",
    ...SHARED_DRIVE_PARAMS,
    corpora: "allDrives",
  });
  const existing = await driveFetch(`/files?${search.toString()}`, {
    method: "GET",
    token,
  });
  let existingId: string | null = null;
  if (existing.ok) {
    const body = (await existing.json()) as { files?: { id: string }[] };
    existingId = body.files?.[0]?.id ?? null;
  }

  const boundary = `kindred${Date.now().toString(16)}`;
  const metadata = existingId
    ? { name, mimeType: SHEET_MIME }
    : { name, mimeType: SHEET_MIME, parents: [folderId] };

  const pre = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${XLSX_MIME}\r\n\r\n`,
    "utf8"
  );
  const post = Buffer.from(`\r\n--${boundary}--`, "utf8");
  const multipartBody = Buffer.concat([pre, xlsx, post]);

  // New file => POST; existing => PATCH the same fileId (new version, same link).
  const uploadPath = existingId
    ? `/files/${existingId}?uploadType=multipart&fields=id,webViewLink&${new URLSearchParams(
        SHARED_DRIVE_PARAMS
      )}`
    : `/files?uploadType=multipart&fields=id,webViewLink&${new URLSearchParams(
        SHARED_DRIVE_PARAMS
      )}`;

  const res = await fetch(
    `https://www.googleapis.com/upload/drive/v3${uploadPath}`,
    {
      method: existingId ? "PATCH" : "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body: new Uint8Array(multipartBody),
      cache: "no-store",
    }
  );
  if (res.status === 401) {
    throw new GoogleDisconnectedError(
      "Google rejected the access token. Reconnect in Settings."
    );
  }
  if (!res.ok) {
    throw new Error(`Drive upload failed (${res.status}): ${await res.text()}`);
  }
  const out = (await res.json()) as { id: string; webViewLink?: string };
  return {
    id: out.id,
    webViewLink: out.webViewLink ?? `https://docs.google.com/spreadsheets/d/${out.id}/edit`,
  };
}

/**
 * Resolve Kindred Finance -> {Year} -> {Month Year} and upload the sheet.
 * parentFolderId is GOOGLE_FINANCE_FOLDER_ID (the Kindred Finance folder).
 */
export async function saveReportToFinance(args: {
  parentFolderId: string;
  year: string; // "2026"
  monthFolder: string; // "November 2026"
  fileName: string; // sheet name (no extension)
  xlsx: Buffer;
}): Promise<{ id: string; webViewLink: string; folderId: string }> {
  const token = await getAccessToken();

  const yearId = await getOrCreateFolder(args.parentFolderId, args.year, token);
  const monthId = await getOrCreateFolder(yearId, args.monthFolder, token);

  const file = await uploadXlsxAsSheet({
    folderId: monthId,
    name: args.fileName,
    xlsx: args.xlsx,
    token,
  });

  return { ...file, folderId: monthId };
}
