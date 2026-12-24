import type { NextRequest, NextResponse } from "next/server";
import { securityHeaders } from "@kyc/ui/server";

export const proxy = (request: NextRequest): NextResponse => securityHeaders(request, { camera: false, player: true });
export const config = { matcher: ["/((?!_next/static|healthz).*)"] };
