export const PPN_RATE = 0.11;

export function formatRupiah(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString("id-ID")}`;
}

export function calculateOrderTotals(
  items: Array<{ unitPrice: number; quantity: number }>
): { subtotal: number; taxAmount: number; totalAmount: number } {
  const subtotal = items.reduce(
    (sum, item) => sum + item.unitPrice * item.quantity,
    0
  );
  const taxAmount = Math.round(subtotal * PPN_RATE);
  const totalAmount = subtotal + taxAmount;
  return { subtotal, taxAmount, totalAmount };
}

export function formatTimeShort(dateInput: string | Date): string {
  const d = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  return d.toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function formatDateId(dateInput: string | Date): string {
  const d = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  return d.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

export function formatTableBadge(tableNumber: string): string {
  const match = tableNumber.match(/(\d+)/);
  if (match) {
    return `T-${match[1].padStart(2, "0")}`;
  }
  if (tableNumber.toLowerCase().includes("takeaway")) {
    return "TW";
  }
  return tableNumber.slice(0, 6).toUpperCase();
}
