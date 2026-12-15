import type { NextRequest } from "next/server";

import { assertMethod, errorResponse } from "@/lib/api";
import { requireApiUser } from "@/lib/auth/guards";
import { subscribeUserEvents, type LiveEvent } from "@/lib/live-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KEEPALIVE_MS = 25_000;

export async function GET(request: NextRequest) {
  try {
    assertMethod(request, ["GET"]);
    const session = await requireApiUser();
    const encoder = new TextEncoder();

    let cleanup: (() => void) | null = null;
    let keepaliveTimer: ReturnType<typeof setInterval> | null = null;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        const closeAll = () => {
          if (closed) return;
          closed = true;
          if (keepaliveTimer) {
            clearInterval(keepaliveTimer);
            keepaliveTimer = null;
          }
          cleanup?.();
          cleanup = null;
          try {
            controller.close();
          } catch {
            // Stream already closed by peer.
          }
        };

        const sendRaw = (chunk: string) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            closeAll();
          }
        };

        const onEvent = (event: LiveEvent) => {
          sendRaw(`event: update\ndata: ${JSON.stringify(event)}\n\n`);
        };

        cleanup = subscribeUserEvents(session.user.id, onEvent);
        sendRaw(`event: ready\ndata: {"ok":true}\n\n`);

        keepaliveTimer = setInterval(() => {
          sendRaw(": ping\n\n");
        }, KEEPALIVE_MS);

        request.signal.addEventListener("abort", closeAll, { once: true });
      },
      cancel() {
        if (keepaliveTimer) {
          clearInterval(keepaliveTimer);
          keepaliveTimer = null;
        }
        cleanup?.();
        cleanup = null;
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
