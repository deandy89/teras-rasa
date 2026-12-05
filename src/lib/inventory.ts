import { eq, inArray, sql } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import {
  ingredients,
  menuItems,
  menuRecipes,
  orderItems,
  stockMovements,
} from "@/db/schema";

/**
 * Atomically deducts raw ingredients based on menu_recipes inside an active transaction.
 * Idempotent per orderId via stock_movements check.
 */
export async function deductStockForPaidOrder(
  tx: AppDatabase,
  orderId: string,
  orderNumber: string
): Promise<string[]> {
  // Prevent duplicate deductions if webhook / settle runs more than once
  const existingUsage = await tx
    .select({ id: stockMovements.id })
    .from(stockMovements)
    .where(eq(stockMovements.orderId, orderId))
    .limit(1);

  if (existingUsage.length > 0) {
    return [];
  }

  const items = await tx
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId));

  const menuIds = items
    .map((item) => item.menuItemId)
    .filter((id): id is string => Boolean(id));

  if (menuIds.length === 0) return [];

  const recipes = await tx
    .select()
    .from(menuRecipes)
    .where(inArray(menuRecipes.menuItemId, menuIds));

  if (recipes.length === 0) return [];

  // Aggregate total required amount per ingredientId
  const requiredByIngredient = new Map<string, number>();
  for (const item of items) {
    if (!item.menuItemId) continue;
    for (const r of recipes) {
      if (r.menuItemId === item.menuItemId) {
        const prev = requiredByIngredient.get(r.ingredientId) ?? 0;
        requiredByIngredient.set(
          r.ingredientId,
          prev + r.quantityNeeded * item.quantity
        );
      }
    }
  }

  const lowStockAlerts: string[] = [];

  for (const [ingredientId, qtyNeeded] of requiredByIngredient.entries()) {
    const [ing] = await tx
      .select()
      .from(ingredients)
      .where(eq(ingredients.id, ingredientId))
      .limit(1);

    if (!ing) continue;

    const newBalance = Math.max(0, ing.currentStock - qtyNeeded);
    await tx
      .update(ingredients)
      .set({
        currentStock: newBalance,
        updatedAt: sql`NOW()`,
      })
      .where(eq(ingredients.id, ingredientId));

    await tx.insert(stockMovements).values({
      ingredientId,
      orderId,
      movementType: "USAGE_SALE",
      delta: -qtyNeeded,
      balanceAfter: newBalance,
      notes: `Pemotongan otomatis pesanan ${orderNumber}`,
    });

    if (newBalance <= ing.minStock) {
      lowStockAlerts.push(`${ing.name} (${newBalance} ${ing.unit})`);
    }

    // If a recipe ingredient is completely depleted, mark dependent menu items unavailable
    if (newBalance === 0) {
      const impactedMenuIds = recipes
        .filter((r) => r.ingredientId === ingredientId)
        .map((r) => r.menuItemId);
      if (impactedMenuIds.length > 0) {
        await tx
          .update(menuItems)
          .set({ isAvailable: false })
          .where(inArray(menuItems.id, impactedMenuIds));
      }
    }
  }

  return lowStockAlerts;
}
