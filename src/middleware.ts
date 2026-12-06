import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const role = request.cookies.get("civitas_role")?.value;

  // Protected citizen routes (/report, /track, /my-reports, /profile)
  if (
    pathname.startsWith("/report") ||
    pathname.startsWith("/my-reports") ||
    pathname.startsWith("/my-reports") ||
    pathname.startsWith("/profile")
  ) {
    if (!role) {
      return NextResponse.redirect(new URL("/login", request.url));
    }
    if (role === "admin") {
      return NextResponse.redirect(new URL("/dashboard", request.url));
    }
    return NextResponse.next();
  }

  // Protected admin route (/dashboard)
  if (pathname.startsWith("/dashboard")) {
    if (!role) {
      return NextResponse.redirect(new URL("/login", request.url));
    }
    if (role !== "admin") {
      return NextResponse.redirect(new URL("/", request.url));
    }
    return NextResponse.next();
  }

  // Login route: redirect already-authenticated users to their home
  if (pathname.startsWith("/login")) {
    if (role === "admin") {
      return NextResponse.redirect(new URL("/dashboard", request.url));
    }
    if (role === "user") {
      return NextResponse.redirect(new URL("/", request.url));
    }
    return NextResponse.next();
  }

  // Home route (/): admins only see dashboard
  if (pathname === "/" && role === "admin") {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/",
    "/login",
    "/report/:path*",
    "/track/:path*",
    "/my-reports/:path*",
    "/profile/:path*",
    "/dashboard/:path*",
  ],
};
