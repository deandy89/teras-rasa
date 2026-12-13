export type RealtimeEventType =
  | "ORDER_CREATED"
  | "ORDER_UPDATED"
  | "PAYMENT_SETTLED"
  | "QRIS_SIGNAL_LOGGED"
  | "STOCK_UPDATED"
  | "MENU_UPDATED"
  | "SHIFT_UPDATED";

export interface RealtimeEvent {
  type: RealtimeEventType;
  orderId?: string;
  orderNumber?: string;
  tableNumber?: string;
  timestamp: string;
  payload?: Record<string, unknown>;
}

type Listener = (event: RealtimeEvent) => void;

const globalForEvents = globalThis as unknown as {
  __terasRasaListeners?: Set<Listener>;
};

function getListeners(): Set<Listener> {
  if (!globalForEvents.__terasRasaListeners) {
    globalForEvents.__terasRasaListeners = new Set();
  }
  return globalForEvents.__terasRasaListeners;
}

export function subscribeEvents(listener: Listener): () => void {
  const listeners = getListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publishEvent(event: Omit<RealtimeEvent, "timestamp">) {
  const fullEvent: RealtimeEvent = {
    ...event,
    timestamp: new Date().toISOString(),
  };
  for (const listener of getListeners()) {
    try {
      listener(fullEvent);
    } catch {
      // Ignore closed stream listener
    }
  }
}
