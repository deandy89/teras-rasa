import { create } from "zustand";

export interface CartItem {
  key: string; // menuItemId + normalized notes
  menuItemId: string;
  name: string;
  unitPrice: number;
  imageUrl: string;
  quantity: number;
  notes: string;
}

interface CartState {
  items: CartItem[];
  addItem: (item: {
    menuItemId: string;
    name: string;
    unitPrice: number;
    imageUrl: string;
    quantity?: number;
    notes?: string;
  }) => void;
  updateQty: (key: string, delta: number) => void;
  updateNotes: (key: string, notes: string) => void;
  removeItem: (key: string) => void;
  clearCart: () => void;
  loadOrderItems: (
    items: Array<{
      menuItemId: string;
      name: string;
      unitPrice: number;
      imageUrl: string;
      quantity: number;
      notes?: string;
    }>
  ) => void;
}

function makeKey(menuItemId: string, notes: string): string {
  return `${menuItemId}::${notes.trim().toLowerCase()}`;
}

export const useCartStore = create<CartState>((set) => ({
  items: [],

  addItem: (incoming) =>
    set((state) => {
      const cleanNotes = (incoming.notes ?? "").trim();
      const key = makeKey(incoming.menuItemId, cleanNotes);
      const qtyToAdd = incoming.quantity ?? 1;
      const existing = state.items.find((i) => i.key === key);
      if (existing) {
        return {
          items: state.items.map((i) =>
            i.key === key ? { ...i, quantity: i.quantity + qtyToAdd } : i
          ),
        };
      }
      return {
        items: [
          ...state.items,
          {
            key,
            menuItemId: incoming.menuItemId,
            name: incoming.name,
            unitPrice: incoming.unitPrice,
            imageUrl: incoming.imageUrl,
            quantity: qtyToAdd,
            notes: cleanNotes,
          },
        ],
      };
    }),

  updateQty: (key, delta) =>
    set((state) => ({
      items: state.items
        .map((i) => (i.key === key ? { ...i, quantity: i.quantity + delta } : i))
        .filter((i) => i.quantity > 0),
    })),

  updateNotes: (key, notes) =>
    set((state) => {
      const target = state.items.find((i) => i.key === key);
      if (!target) return state;
      const cleanNotes = notes.trim();
      const newKey = makeKey(target.menuItemId, cleanNotes);
      if (newKey === key) {
        return {
          items: state.items.map((i) =>
            i.key === key ? { ...i, notes: cleanNotes } : i
          ),
        };
      }
      const duplicate = state.items.find((i) => i.key === newKey);
      if (duplicate) {
        return {
          items: state.items
            .filter((i) => i.key !== key)
            .map((i) =>
              i.key === newKey
                ? { ...i, quantity: i.quantity + target.quantity }
                : i
            ),
        };
      }
      return {
        items: state.items.map((i) =>
          i.key === key ? { ...i, key: newKey, notes: cleanNotes } : i
        ),
      };
    }),

  removeItem: (key) =>
    set((state) => ({
      items: state.items.filter((i) => i.key !== key),
    })),

  clearCart: () => set({ items: [] }),

  loadOrderItems: (incoming) =>
    set({
      items: incoming.map((item) => {
        const cleanNotes = (item.notes ?? "").trim();
        return {
          key: makeKey(item.menuItemId, cleanNotes),
          menuItemId: item.menuItemId,
          name: item.name,
          unitPrice: item.unitPrice,
          imageUrl: item.imageUrl,
          quantity: item.quantity,
          notes: cleanNotes,
        };
      }),
    }),
}));
