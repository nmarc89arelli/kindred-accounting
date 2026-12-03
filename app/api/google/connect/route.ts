import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { getSession } from "@/lib/roles";
import { buildAuthUrl } from "@/lib/google/auth";

export async function GET(request: Request) {
  const session = await getSession();
  if (!session || session.role !== "admin") {
    return NextResponse.redirect(new URL("/", process.env.NEXT_PUBLIC_APP_URL!));
  }

  const state = randomBytes(16).toString("base64url");
  const res = NextResponse.redirect(buildAuthUrl(state));

  // CSRF: state round-trips through a short-lived, httpOnly cookie.
  res.cookies.set("google_oauth_state", state, {
    httpOnly: true,
    secure: new URL(request.url).protocol === "https:",
    sameSite: "lax",
    maxAge: 600,
    path: "/api/google",
  });
  return res;
}
