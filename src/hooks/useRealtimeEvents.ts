"use client";

import { useEffect } from "react";

export function useRealtimeEvents(
  onEvent: (event: {
    type: string;
    orderId?: string;
    orderNumber?: string;
    tableNumber?: string;
    payload?: Record<string, unknown>;
  }) => void
) {
  useEffect(() => {
    const es = new EventSource("/api/events");

    const handleUpdate = (e: MessageEvent) => {
      try {
        const parsed = JSON.parse(e.data);
        onEvent(parsed);
      } catch {
        // Ignore invalid payload
      }
    };

    es.addEventListener("update", handleUpdate);
    return () => {
      es.removeEventListener("update", handleUpdate);
      es.close();
    };
  }, [onEvent]);
}
