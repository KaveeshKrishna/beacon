import type { NextRequest } from "next/server";

import { assertMethod, errorResponse, ok } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/guards";
import { listActivity } from "@/lib/data/activity";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    assertMethod(request, ["GET"]);
    const session = await requireApiUser();
    const entries = await listActivity(session.user.id, 140);
    return ok({ entries });
  } catch (error) {
    return errorResponse(error);
  }
}
