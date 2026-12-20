import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const cafeTables = pgTable("cafe_tables", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: varchar("code", { length: 30 }).notNull().unique(),
  label: varchar("label", { length: 40 }).notNull(),
  area: varchar("area", { length: 40 }).notNull().default("Teras Utama"),
  capacity: integer("capacity").notNull().default(4),
  isActive: boolean("is_active").notNull().default(true),
});

export const categories = pgTable("categories", {
  id: uuid("id").defaultRandom().primaryKey(),
  slug: varchar("slug", { length: 50 }).notNull().unique(),
  name: varchar("name", { length: 80 }).notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const menuItems = pgTable("menu_items", {
  id: uuid("id").defaultRandom().primaryKey(),
  categoryId: uuid("category_id")
    .notNull()
    .references(() => categories.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 120 }).notNull(),
  description: text("description").notNull().default(""),
  price: integer("price").notNull(),
  imageUrl: text("image_url").notNull(),
  prepStation: varchar("prep_station", { length: 20 }).notNull().default("BAR"),
  isAvailable: boolean("is_available").notNull().default(true),
  isFavorite: boolean("is_favorite").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const ingredients = pgTable("ingredients", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 120 }).notNull().unique(),
  unit: varchar("unit", { length: 24 }).notNull(),
  currentStock: doublePrecision("current_stock").notNull().default(0),
  minStock: doublePrecision("min_stock").notNull().default(50),
  costPerUnit: integer("cost_per_unit").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const menuRecipes = pgTable("menu_recipes", {
  id: uuid("id").defaultRandom().primaryKey(),
  menuItemId: uuid("menu_item_id")
    .notNull()
    .references(() => menuItems.id, { onDelete: "cascade" }),
  ingredientId: uuid("ingredient_id")
    .notNull()
    .references(() => ingredients.id, { onDelete: "cascade" }),
  quantityNeeded: doublePrecision("quantity_needed").notNull(),
  usageUnit: varchar("usage_unit", { length: 24 }),
});

// 1. Pesanan Utama (Blueprint Section 6)
export const orders = pgTable("orders", {
  id: uuid("id").defaultRandom().primaryKey(),
  orderNumber: varchar("order_number", { length: 20 }).notNull().unique(),
  tableNumber: varchar("table_number", { length: 20 }).notNull(),
  customerName: varchar("customer_name", { length: 100 }),
  orderSource: varchar("order_source", { length: 20 }).notNull(), // 'QR_SELF_ORDER' | 'POS_CASHIER'
  orderStatus: varchar("order_status", { length: 20 }).notNull(), // 'BARU' | 'DIPROSES' | 'SIAP_SAJI' | 'SELESAI' | 'BATAL'
  paymentStatus: varchar("payment_status", { length: 20 }).notNull(), // 'UNPAID' | 'PENDING_QRIS' | 'PAID' | 'EXPIRED'
  subtotal: integer("subtotal").notNull(),
  taxAmount: integer("tax_amount").notNull(), // PPN 11%
  totalAmount: integer("total_amount").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

// 2. Detail Item Pesanan (Blueprint Section 6)
export const orderItems = pgTable("order_items", {
  id: uuid("id").defaultRandom().primaryKey(),
  orderId: uuid("order_id")
    .notNull()
    .references(() => orders.id, { onDelete: "cascade" }),
  menuItemId: uuid("menu_item_id").references(() => menuItems.id, {
    onDelete: "set null",
  }),
  itemName: varchar("item_name", { length: 120 }).notNull(),
  unitPrice: integer("unit_price").notNull(),
  quantity: integer("quantity").notNull(),
  notes: text("notes"),
});

// 3. Transaksi Pembayaran (Blueprint Section 6)
export const payments = pgTable("payments", {
  id: uuid("id").defaultRandom().primaryKey(),
  orderId: uuid("order_id")
    .notNull()
    .references(() => orders.id, { onDelete: "cascade" }),
  paymentMethod: varchar("payment_method", { length: 20 }).notNull(), // 'CASH' | 'QRIS' | 'DEBIT'
  gatewayProvider: varchar("gateway_provider", { length: 30 }), // 'ANDROID_QRIS_LISTENER' | 'MANUAL'
  gatewayRefId: varchar("gateway_ref_id", { length: 100 }).unique(),
  qrisString: text("qris_string"),
  grossAmount: integer("gross_amount").notNull(),
  mdrFee: integer("mdr_fee").notNull().default(0),
  netAmount: integer("net_amount").notNull(),
  cashReceived: integer("cash_received"),
  cashChange: integer("cash_change"),
  status: varchar("status", { length: 20 }).notNull(), // 'PENDING' | 'SETTLED' | 'EXPIRED' | 'FAILED'
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  settledAt: timestamp("settled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// 4. Log Audit Pembayaran (Append-Only / Immutable) (Blueprint Section 6)
export const paymentAuditLogs = pgTable("payment_audit_logs", {
  id: uuid("id").defaultRandom().primaryKey(),
  paymentId: uuid("payment_id").references(() => payments.id, {
    onDelete: "set null",
  }),
  orderId: uuid("order_id").references(() => orders.id, {
    onDelete: "set null",
  }),
  eventType: varchar("event_type", { length: 50 }).notNull(), // 'QRIS_CREATED' | 'WEBHOOK_SETTLED' | 'CASH_CONFIRMED' | 'DEBIT_CONFIRMED' | 'QRIS_EXPIRED'
  actor: varchar("actor", { length: 50 }).notNull(), // 'SYSTEM_WEBHOOK' | 'CASHIER:nama'
  rawPayload: jsonb("raw_payload"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// 5. Manajemen Shift & Rekonsiliasi Kasir (Blueprint Section 6)
export const cashierShifts = pgTable("cashier_shifts", {
  id: uuid("id").defaultRandom().primaryKey(),
  cashierName: varchar("cashier_name", { length: 100 }).notNull(),
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  openingCash: integer("opening_cash").notNull(),
  expectedCash: integer("expected_cash"),
  actualCash: integer("actual_cash"),
  verifiedQrisTotal: integer("verified_qris_total"),
  verifiedDebitTotal: integer("verified_debit_total"),
  cashVariance: integer("cash_variance"),
  notes: text("notes"),
});

export const stockMovements = pgTable("stock_movements", {
  id: uuid("id").defaultRandom().primaryKey(),
  ingredientId: uuid("ingredient_id")
    .notNull()
    .references(() => ingredients.id, { onDelete: "cascade" }),
  orderId: uuid("order_id").references(() => orders.id, {
    onDelete: "set null",
  }),
  movementType: varchar("movement_type", { length: 30 }).notNull(), // 'RESTOCK' | 'USAGE_SALE' | 'ADJUSTMENT'
  delta: doublePrecision("delta").notNull(),
  balanceAfter: doublePrecision("balance_after").notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// 6. Akun Staf (Dikelola Penuh oleh Owner - RBAC & Auth)
export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 100 }).notNull(),
  username: varchar("username", { length: 60 }).notNull().unique(),
  email: varchar("email", { length: 120 }).unique(),
  role: varchar("role", { length: 20 }).notNull(), // 'CASHIER' | 'KITCHEN' | 'MANAGER' | 'OWNER'
  pinHash: text("pin_hash"),
  passwordHash: text("password_hash"),
  failedPinAttempts: integer("failed_pin_attempts").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  isActive: boolean("is_active").notNull().default(true),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

// 7. Sesi Staf (HttpOnly Cookie)
export const staffSessions = pgTable("staff_sessions", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  role: varchar("role", { length: 20 }).notNull(),
  deviceLabel: varchar("device_label", { length: 120 }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// 8. Sesi Meja Pelanggan (Guest QR Session)
export const tableGuestSessions = pgTable("table_guest_sessions", {
  id: uuid("id").defaultRandom().primaryKey(),
  tableCode: varchar("table_code", { length: 30 }).notNull(),
  sessionTokenHash: text("session_token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// 9. Log Akses & Aksi Sensitif (Append-Only)
export const accessAuditLogs = pgTable("access_audit_logs", {
  id: uuid("id").defaultRandom().primaryKey(),
  actorUserId: uuid("actor_user_id").references(() => users.id, {
    onDelete: "set null",
  }),
  actorRole: varchar("actor_role", { length: 20 }).notNull(),
  action: varchar("action", { length: 80 }).notNull(),
  targetResource: varchar("target_resource", { length: 120 }),
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// 10. Perangkat Android Bridge QRIS Listener
export const qrisListenerDevices = pgTable("qris_listener_devices", {
  id: uuid("id").defaultRandom().primaryKey(),
  deviceId: varchar("device_id", { length: 100 }).notNull().unique(),
  deviceName: varchar("device_name", { length: 100 }),
  secretKey: text("secret_key").notNull(),
  merchantCode: varchar("merchant_code", { length: 100 }),
  isActive: boolean("is_active").notNull().default(true),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// 11. Log & Idempotensi Sinyal Notifikasi QRIS Listener
export const qrisSignalLogs = pgTable("qris_signal_logs", {
  id: uuid("id").defaultRandom().primaryKey(),
  notificationHash: varchar("notification_hash", { length: 128 }).notNull().unique(),
  deviceId: varchar("device_id", { length: 100 })
    .notNull()
    .references(() => qrisListenerDevices.deviceId, { onDelete: "cascade" }),
  gatewayRefId: varchar("gateway_ref_id", { length: 120 }),
  sourcePackage: varchar("source_package", { length: 160 }).notNull(),
  sourceAppName: varchar("source_app_name", { length: 120 }),
  title: text("title"),
  rawText: text("raw_text").notNull(),
  parsedAmount: integer("parsed_amount").notNull(),
  notifiedAt: timestamp("notified_at", { withTimezone: true }),
  orderId: uuid("order_id").references(() => orders.id, {
    onDelete: "set null",
  }),
  paymentId: uuid("payment_id").references(() => payments.id, {
    onDelete: "set null",
  }),
  matchStatus: varchar("match_status", { length: 30 }).notNull(), // 'MATCHED' | 'UNMATCHED' | 'AMBIGUOUS' | 'AMOUNT_MISMATCH' | 'IGNORED'
  rawPayload: jsonb("raw_payload"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// 12. Pengaturan Outlet & QRIS Asli
export const storeSettings = pgTable("store_settings", {
  key: varchar("key", { length: 80 }).primaryKey(),
  value: text("value").notNull().default(""),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
