import type { NextRequest } from "next/server";

import { assertMethod, errorResponse, ok } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/guards";
import { getOverviewPayload } from "@/lib/data/overview";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    assertMethod(request, ["GET"]);
    const session = await requireApiUser();
    const overview = await getOverviewPayload(session.user.id);
    return ok(overview);
  } catch (error) {
    return errorResponse(error);
  }
}
