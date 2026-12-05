import Dexie, { type Table } from "dexie";

export interface CachedMenuItem {
  id: string;
  categoryId: string;
  categoryName: string;
  categorySlug: string;
  name: string;
  description: string;
  price: number;
  imageUrl: string;
  prepStation: string;
  isAvailable: boolean;
  isFavorite: boolean;
}

export interface CachedTable {
  id: string;
  code: string;
  label: string;
  area: string;
}

export interface PendingOfflineTransaction {
  localId: string;
  createdAt: string;
  payload: {
    tableNumber: string;
    customerName: string;
    cashierName: string;
    paymentMethod: "CASH" | "DEBIT";
    cashReceived?: number;
    items: Array<{
      menuItemId: string;
      itemName: string;
      unitPrice: number;
      quantity: number;
      notes?: string;
    }>;
  };
  synced: number; // 0 = pending, 1 = synced
}

class TerasRasaOfflineDB extends Dexie {
  menuItems!: Table<CachedMenuItem, string>;
  cafeTables!: Table<CachedTable, string>;
  pendingTransactions!: Table<PendingOfflineTransaction, string>;

  constructor() {
    super("teras_rasa_offline_v1");
    this.version(1).stores({
      menuItems: "id, categorySlug, isAvailable",
      cafeTables: "id, code",
      pendingTransactions: "localId, synced, createdAt",
    });
  }
}

export const offlineDb =
  typeof window !== "undefined" ? new TerasRasaOfflineDB() : null;
