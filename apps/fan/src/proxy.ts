import { NextResponse, type NextRequest } from "next/server";

/** A dedicated Express deployment never serves legacy demo pages/actions. */
export function proxy(request: NextRequest) {
  if (process.env.EXPRESS_ORDERING_ENABLED !== "true") return NextResponse.next();
  const pathname=request.nextUrl.pathname;
  if ((pathname==="/express" && (request.method==="GET" || request.method==="HEAD")) || pathname==="/api/express" || pathname.startsWith("/_next/static/")) return NextResponse.next();
  if (pathname==="/" && request.method==="GET") return NextResponse.redirect(new URL("/express",request.url));
  return new NextResponse(null,{status:404});
}
