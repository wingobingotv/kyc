import type { NextRequest, NextResponse } from "next/server";
import { callHost, securityHeaders } from "@kyc/ui/server";

export const proxy = (request: NextRequest): NextResponse => securityHeaders(request, { camera: true, microphone: true, calls: callHost() });
export const config = { matcher: ["/((?!_next/static|healthz).*)"] };
