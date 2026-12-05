import { NextResponse } from "next/server";
import { subscribeEvents } from "@/lib/events";
import {
  getVerifiedStaffSession,
  getVerifiedTableGuestSession,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const staff = await getVerifiedStaffSession();
  const guest = staff ? null : await getVerifiedTableGuestSession();

  if (!staff && !guest) {
    return NextResponse.json(
      { error: "Autentikasi atau sesi meja diperlukan untuk stream." },
      { status: 401 }
    );
  }

  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream({
    start(controller) {
      const send = (eventName: string, data: unknown) => {
        try {
          controller.enqueue(
            encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        } catch {
          // Stream already closed
        }
      };

      send("connected", { ok: true, timestamp: new Date().toISOString() });

      unsubscribe = subscribeEvents((evt) => {
        if (guest) {
          // Guest QR session only receives catalog/stock updates or events for their own table
          if (
            evt.tableNumber &&
            evt.tableNumber.toLowerCase() !== guest.tableLabel.toLowerCase()
          ) {
            return;
          }
        }
        send("update", evt);
      });

      heartbeat = setInterval(() => {
        send("ping", { ts: Date.now() });
      }, 20_000);
    },
    cancel() {
      if (heartbeat) clearInterval(heartbeat);
      if (unsubscribe) unsubscribe();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
