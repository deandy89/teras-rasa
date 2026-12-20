import { count } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { getDb, getDbState, runRawSql } from "./index";
import {
  cafeTables,
  cashierShifts,
  categories,
  ingredients,
  menuItems,
  menuRecipes,
  orderItems,
  orders,
  paymentAuditLogs,
  payments,
  stockMovements,
  users,
} from "./schema";
import { calculateMdrFee } from "@/lib/qris";

const DDL_SQL = `
CREATE TABLE IF NOT EXISTS cafe_tables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(30) NOT NULL UNIQUE,
  label VARCHAR(40) NOT NULL,
  area VARCHAR(40) NOT NULL DEFAULT 'Teras Utama',
  capacity INTEGER NOT NULL DEFAULT 4,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(50) NOT NULL UNIQUE,
  name VARCHAR(80) NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS menu_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL,
  image_url TEXT NOT NULL,
  prep_station VARCHAR(20) NOT NULL DEFAULT 'BAR',
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  is_favorite BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ingredients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL UNIQUE,
  unit VARCHAR(24) NOT NULL,
  current_stock DOUBLE PRECISION NOT NULL DEFAULT 0,
  min_stock DOUBLE PRECISION NOT NULL DEFAULT 50,
  cost_per_unit INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS menu_recipes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  menu_item_id UUID NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  ingredient_id UUID NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  quantity_needed DOUBLE PRECISION NOT NULL,
  usage_unit VARCHAR(24)
);

CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number VARCHAR(20) NOT NULL UNIQUE,
  table_number VARCHAR(20) NOT NULL,
  customer_name VARCHAR(100),
  order_source VARCHAR(20) NOT NULL,
  order_status VARCHAR(20) NOT NULL,
  payment_status VARCHAR(20) NOT NULL,
  subtotal INTEGER NOT NULL,
  tax_amount INTEGER NOT NULL,
  total_amount INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id UUID REFERENCES menu_items(id) ON DELETE SET NULL,
  item_name VARCHAR(120) NOT NULL,
  unit_price INTEGER NOT NULL,
  quantity INTEGER NOT NULL,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  payment_method VARCHAR(20) NOT NULL,
  gateway_provider VARCHAR(30),
  gateway_ref_id VARCHAR(100) UNIQUE,
  qris_string TEXT,
  gross_amount INTEGER NOT NULL,
  mdr_fee INTEGER NOT NULL DEFAULT 0,
  net_amount INTEGER NOT NULL,
  cash_received INTEGER,
  cash_change INTEGER,
  status VARCHAR(20) NOT NULL,
  expires_at TIMESTAMPTZ,
  settled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  event_type VARCHAR(50) NOT NULL,
  actor VARCHAR(50) NOT NULL,
  raw_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cashier_shifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cashier_name VARCHAR(100) NOT NULL,
  opened_at TIMESTAMPTZ NOT NULL,
  closed_at TIMESTAMPTZ,
  opening_cash INTEGER NOT NULL,
  expected_cash INTEGER,
  actual_cash INTEGER,
  verified_qris_total INTEGER,
  verified_debit_total INTEGER,
  cash_variance INTEGER,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ingredient_id UUID NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  movement_type VARCHAR(30) NOT NULL,
  delta DOUBLE PRECISION NOT NULL,
  balance_after DOUBLE PRECISION NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(100) NOT NULL,
  username VARCHAR(60) UNIQUE NOT NULL,
  email VARCHAR(120) UNIQUE,
  role VARCHAR(20) NOT NULL CHECK (role IN ('CASHIER', 'KITCHEN', 'MANAGER', 'OWNER')),
  pin_hash TEXT,
  password_hash TEXT,
  failed_pin_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staff_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  role VARCHAR(20) NOT NULL,
  device_label VARCHAR(120),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS table_guest_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  table_code VARCHAR(30) NOT NULL,
  session_token_hash TEXT UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS access_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role VARCHAR(20) NOT NULL,
  action VARCHAR(80) NOT NULL,
  target_resource VARCHAR(120),
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS qris_listener_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id VARCHAR(100) UNIQUE NOT NULL,
  device_name VARCHAR(100),
  secret_key TEXT NOT NULL,
  merchant_code VARCHAR(100),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS qris_signal_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_hash VARCHAR(128) UNIQUE NOT NULL,
  device_id VARCHAR(100) NOT NULL REFERENCES qris_listener_devices(device_id) ON DELETE CASCADE,
  gateway_ref_id VARCHAR(120),
  source_package VARCHAR(160) NOT NULL,
  source_app_name VARCHAR(120),
  title TEXT,
  raw_text TEXT NOT NULL,
  parsed_amount INTEGER NOT NULL,
  notified_at TIMESTAMPTZ,
  order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
  match_status VARCHAR(30) NOT NULL,
  raw_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS store_settings (
  key VARCHAR(80) PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE menu_items ALTER COLUMN image_url TYPE TEXT;
ALTER TABLE ingredients ALTER COLUMN current_stock TYPE DOUBLE PRECISION;
ALTER TABLE ingredients ALTER COLUMN min_stock TYPE DOUBLE PRECISION;
ALTER TABLE menu_recipes ALTER COLUMN quantity_needed TYPE DOUBLE PRECISION;
ALTER TABLE menu_recipes ADD COLUMN IF NOT EXISTS usage_unit VARCHAR(24);
ALTER TABLE stock_movements ALTER COLUMN delta TYPE DOUBLE PRECISION;
ALTER TABLE stock_movements ALTER COLUMN balance_after TYPE DOUBLE PRECISION;
UPDATE menu_recipes SET usage_unit = i.unit FROM ingredients i WHERE menu_recipes.ingredient_id = i.id AND menu_recipes.usage_unit IS NULL;
`;

async function seedInitialData() {
  const db = getDb();
  const existingCats = await db.select({ total: count() }).from(categories);
  if ((existingCats[0]?.total ?? 0) > 0) {
    return;
  }

  // 1. Seed 12 cafe tables (matching Meja 12 in Self-Order & POS mockups)
  const tableRows = Array.from({ length: 12 }, (_, idx) => {
    const num = idx + 1;
    const area =
      num <= 4 ? "Teras Depan" : num <= 8 ? "Pendopo Tengah" : "Ruang Dalam";
    return {
      code: `meja-${num}`,
      label: `Meja ${num}`,
      area,
      capacity: num % 4 === 0 ? 6 : 4,
      isActive: true,
    };
  });
  await db.insert(cafeTables).values(tableRows);

  // 2. Seed Categories (matching UI Ref 1)
  const insertedCats = await db
    .insert(categories)
    .values([
      { slug: "kopi-nusantara", name: "Kopi Nusantara", sortOrder: 1 },
      { slug: "teh-rempah", name: "Teh & Rempah", sortOrder: 2 },
      { slug: "kudapan-teras", name: "Kudapan Teras", sortOrder: 3 },
      { slug: "makanan-utama", name: "Makanan Utama", sortOrder: 4 },
    ])
    .returning();

  const catMap = new Map(insertedCats.map((c) => [c.slug, c.id]));

  // 3. Seed Ingredients (matching Admin stock warning mockups: Beras, Kopi Robusta, plus 3 other low-stock items = 5 Bahan Menipis)
  const insertedIngredients = await db
    .insert(ingredients)
    .values([
      { name: "Beras", unit: "porsi", currentStock: 50, minStock: 80, costPerUnit: 3500 },
      { name: "Kopi Robusta", unit: "shot", currentStock: 40, minStock: 60, costPerUnit: 4000 },
      { name: "Kopi Arabika Gayo", unit: "kg", currentStock: 1.8, minStock: 0.5, costPerUnit: 250000 },
      { name: "Kopi Luwak", unit: "kg", currentStock: 0.6, minStock: 0.2, costPerUnit: 850000 },
      { name: "Susu Segar", unit: "liter", currentStock: 1.4, minStock: 2.0, costPerUnit: 22000 },
      { name: "Gula Aren Cair", unit: "liter", currentStock: 0.9, minStock: 1.2, costPerUnit: 35000 },
      { name: "Teh Melati", unit: "kantong", currentStock: 75, minStock: 100, costPerUnit: 1200 },
      { name: "Jahe Merah & Rempah", unit: "porsi", currentStock: 120, minStock: 40, costPerUnit: 3000 },
      { name: "Pisang Kepok", unit: "sisir", currentStock: 35, minStock: 10, costPerUnit: 6000 },
      { name: "Roti Tawar Tebal", unit: "lapis", currentStock: 90, minStock: 25, costPerUnit: 2500 },
      { name: "Tahu Putih", unit: "pcs", currentStock: 180, minStock: 60, costPerUnit: 800 },
      { name: "Daging Ayam Fillet", unit: "kg", currentStock: 6.5, minStock: 1.5, costPerUnit: 55000 },
      { name: "Telur Ayam", unit: "butir", currentStock: 110, minStock: 30, costPerUnit: 2200 },
      { name: "Bumbu Rempah Teras", unit: "porsi", currentStock: 140, minStock: 35, costPerUnit: 2000 },
    ])
    .returning();

  const ingMap = new Map(insertedIngredients.map((i) => [i.name, i.id]));

  // 4. Seed Menu Items (incorporating all items from UI References 1, 2, 3, 4)
  const insertedMenu = await db
    .insert(menuItems)
    .values([
      {
        categoryId: catMap.get("kopi-nusantara")!,
        name: "Kopi Tubruk Gayo",
        description: "Seduhan klasik kopi Aceh Gayo sangrai sedang dengan ampas halus dan aroma rempah.",
        price: 18000,
        imageUrl: "/menu/kopi-tubruk.svg",
        prepStation: "BAR",
        isAvailable: true,
        isFavorite: true,
      },
      {
        categoryId: catMap.get("kopi-nusantara")!,
        name: "Es Kopi Susu Teras",
        description: "Espresso robusta Nusantara berpadu susu segar dan gula aren organik racikan teras.",
        price: 18000,
        imageUrl: "/menu/es-kopi-susu.svg",
        prepStation: "BAR",
        isAvailable: true,
        isFavorite: true,
      },
      {
        categoryId: catMap.get("kopi-nusantara")!,
        name: "Kopi Luwak",
        description: "Kopi luwak pilihan dengan profil rasa lembut, cokelat hitam, dan aftertaste panjang.",
        price: 45000,
        imageUrl: "/menu/kopi-luwak.svg",
        prepStation: "BAR",
        isAvailable: true,
        isFavorite: false,
      },
      {
        categoryId: catMap.get("kopi-nusantara")!,
        name: "Kopi Lanang",
        description: "Biji tunggal peaberry berkarakter tegas, pekat, dan hangat di tenggorokan.",
        price: 25000,
        imageUrl: "/menu/kopi-lanang.svg",
        prepStation: "BAR",
        isAvailable: true,
        isFavorite: false,
      },
      {
        categoryId: catMap.get("kopi-nusantara")!,
        name: "Kopi Sembrung",
        description: "Kopi tubruk arang klasik disajikan di cangkir enamel dengan gula batu terpisah.",
        price: 24000,
        imageUrl: "/menu/kopi-sembrung.svg",
        prepStation: "BAR",
        isAvailable: true,
        isFavorite: true,
      },
      {
        categoryId: catMap.get("teh-rempah")!,
        name: "Es Teh Manis",
        description: "Teh melati seduhan pot tanah liat dengan gula tebu murni dan es kristal.",
        price: 10000,
        imageUrl: "/menu/es-teh-manis.svg",
        prepStation: "BAR",
        isAvailable: true,
        isFavorite: true,
      },
      {
        categoryId: catMap.get("teh-rempah")!,
        name: "Wedang Ronde",
        description: "Kuah jahe merah hangat berisi bola ketan isi kacang, kolang-kaling, dan kacang sangrai.",
        price: 18000,
        imageUrl: "/menu/wedang-ronde.svg",
        prepStation: "BAR",
        isAvailable: true,
        isFavorite: true,
      },
      {
        categoryId: catMap.get("teh-rempah")!,
        name: "Wedang Jahe Rempah",
        description: "Seduhan jahe bakar, serai, kayu manis, dan cengkeh khas pendopo Nusantara.",
        price: 16000,
        imageUrl: "/menu/wedang-jahe.svg",
        prepStation: "BAR",
        isAvailable: true,
        isFavorite: false,
      },
      {
        categoryId: catMap.get("teh-rempah")!,
        name: "Teh Tarik Pandan",
        description: "Teh hitam pekat ditarik lembut bersama susu evaporasi dan ekstrak pandan wangi.",
        price: 16000,
        imageUrl: "/menu/teh-tarik-pandan.svg",
        prepStation: "BAR",
        isAvailable: true,
        isFavorite: false,
      },
      {
        categoryId: catMap.get("kudapan-teras")!,
        name: "Pisang Goreng",
        description: "Pisang kepok renyah berbalut adonan rempah ringan dan siraman gula aren.",
        price: 25000,
        imageUrl: "/menu/pisang-goreng.svg",
        prepStation: "KITCHEN",
        isAvailable: true,
        isFavorite: true,
      },
      {
        categoryId: catMap.get("kudapan-teras")!,
        name: "Roti Bakar",
        description: "Roti panggang mentega klasik dengan isian cokelat keju atau selai srikaya.",
        price: 18000,
        imageUrl: "/menu/roti-bakar.svg",
        prepStation: "KITCHEN",
        isAvailable: true,
        isFavorite: true,
      },
      {
        categoryId: catMap.get("kudapan-teras")!,
        name: "Tahu Bulat",
        description: "Tahu bulat goreng dadakan renyah di luar, lembut di dalam, lengkap dengan sambal kecap.",
        price: 25000,
        imageUrl: "/menu/tahu-bulat.svg",
        prepStation: "KITCHEN",
        isAvailable: true,
        isFavorite: true,
      },
      {
        categoryId: catMap.get("kudapan-teras")!,
        name: "Sate Ayam Teras",
        description: "Tusukan sate ayam panggang arang dengan bumbu kacang halus dan bawang goreng.",
        price: 25000,
        imageUrl: "/menu/sate-ayam.svg",
        prepStation: "KITCHEN",
        isAvailable: true,
        isFavorite: true,
      },
      {
        categoryId: catMap.get("makanan-utama")!,
        name: "Nasi Goreng Kampung",
        description: "Nasi goreng bumbu terasi kampung dengan telur mata sapi, acar, dan kerupuk.",
        price: 25000,
        imageUrl: "/menu/nasi-goreng-kampung.svg",
        prepStation: "KITCHEN",
        isAvailable: true,
        isFavorite: true,
      },
      {
        categoryId: catMap.get("makanan-utama")!,
        name: "Nasi Goreng Teras",
        description: "Nasi goreng spesial warisan Nusantara dengan ayam suwir, dua telur, dan sate lilit.",
        price: 32000,
        imageUrl: "/menu/nasi-goreng-teras.svg",
        prepStation: "KITCHEN",
        isAvailable: true,
        isFavorite: true,
      },
    ])
    .returning();

  const menuMap = new Map(insertedMenu.map((m) => [m.name, m]));

  // 5. Seed Menu Recipes (automatic ingredient deduction mapping with explicit recipe usage units)
  const recipeSpecs: Array<[string, string, number, string]> = [
    ["Kopi Tubruk Gayo", "Kopi Arabika Gayo", 18, "gram"],
    ["Es Kopi Susu Teras", "Kopi Robusta", 1, "shot"],
    ["Es Kopi Susu Teras", "Susu Segar", 120, "ml"],
    ["Es Kopi Susu Teras", "Gula Aren Cair", 25, "ml"],
    ["Kopi Luwak", "Kopi Luwak", 15, "gram"],
    ["Kopi Lanang", "Kopi Arabika Gayo", 20, "gram"],
    ["Kopi Sembrung", "Kopi Robusta", 1, "shot"],
    ["Es Teh Manis", "Teh Melati", 1, "kantong"],
    ["Wedang Ronde", "Jahe Merah & Rempah", 1, "porsi"],
    ["Wedang Jahe Rempah", "Jahe Merah & Rempah", 1, "porsi"],
    ["Teh Tarik Pandan", "Teh Melati", 1, "kantong"],
    ["Teh Tarik Pandan", "Susu Segar", 100, "ml"],
    ["Pisang Goreng", "Pisang Kepok", 1, "sisir"],
    ["Pisang Goreng", "Gula Aren Cair", 15, "ml"],
    ["Roti Bakar", "Roti Tawar Tebal", 2, "lapis"],
    ["Tahu Bulat", "Tahu Putih", 6, "pcs"],
    ["Sate Ayam Teras", "Daging Ayam Fillet", 150, "gram"],
    ["Sate Ayam Teras", "Bumbu Rempah Teras", 1, "porsi"],
    ["Nasi Goreng Kampung", "Beras", 1, "porsi"],
    ["Nasi Goreng Kampung", "Telur Ayam", 1, "butir"],
    ["Nasi Goreng Kampung", "Bumbu Rempah Teras", 1, "porsi"],
    ["Nasi Goreng Teras", "Beras", 1, "porsi"],
    ["Nasi Goreng Teras", "Daging Ayam Fillet", 100, "gram"],
    ["Nasi Goreng Teras", "Telur Ayam", 2, "butir"],
    ["Nasi Goreng Teras", "Bumbu Rempah Teras", 1, "porsi"],
  ];

  const recipeRows = recipeSpecs
    .map(([menuName, ingName, qty, usageUnit]) => {
      const m = menuMap.get(menuName);
      const ingId = ingMap.get(ingName);
      if (!m || !ingId) return null;
      return {
        menuItemId: m.id,
        ingredientId: ingId,
        quantityNeeded: qty,
        usageUnit,
      };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);

  if (recipeRows.length > 0) {
    await db.insert(menuRecipes).values(recipeRows);
  }

  if (process.env.SEED_DEMO_DATA !== "1") {
    return;
  }

  // 6. Optional demo shift & sample orders (only when SEED_DEMO_DATA=1)
  const now = new Date();
  const shiftStart = new Date(now);
  shiftStart.setHours(8, 0, 0, 0);

  await db.insert(cashierShifts).values({
    cashierName: "Syahrievl",
    openedAt: shiftStart,
    openingCash: 500000,
    notes: "Shift pagi pembukaan kas laci Teras Rasa",
  });

  // 7. Seed realistic today's orders across KDS stages & payment methods + 1 unpaid QR self-order
  const sampleOrders = [
    {
      orderNumber: "TR-1021",
      tableNumber: "Meja 13",
      customerName: "Raka",
      orderSource: "POS_CASHIER",
      orderStatus: "SELESAI",
      paymentStatus: "PAID",
      method: "CASH" as const,
      minutesAgo: 95,
      items: [
        { name: "Roti Bakar", qty: 3, notes: "Cokelat keju, potong 4" },
        { name: "Kopi Sembrung", qty: 2, notes: "Gula terpisah" },
      ],
    },
    {
      orderNumber: "TR-1022",
      tableNumber: "Meja 12",
      customerName: "Dina",
      orderSource: "QR_SELF_ORDER",
      orderStatus: "SIAP_SAJI",
      paymentStatus: "PAID",
      method: "QRIS" as const,
      minutesAgo: 18,
      items: [
        { name: "Es Teh Manis", qty: 1, notes: "Es dipisah" },
        { name: "Nasi Goreng Teras", qty: 1, notes: "Pedas sedang" },
      ],
    },
    {
      orderNumber: "TR-1023",
      tableNumber: "Meja 13",
      customerName: "Bima",
      orderSource: "POS_CASHIER",
      orderStatus: "DIPROSES",
      paymentStatus: "PAID",
      method: "DEBIT" as const,
      minutesAgo: 7,
      items: [
        { name: "Nasi Goreng Kampung", qty: 1, notes: "Pedas sedang" },
        { name: "Kopi Tubruk Gayo", qty: 1, notes: "Tanpa gula" },
      ],
    },
    {
      orderNumber: "TR-1024",
      tableNumber: "Meja 4",
      customerName: "Arif",
      orderSource: "QR_SELF_ORDER",
      orderStatus: "BARU",
      paymentStatus: "PAID",
      method: "QRIS" as const,
      minutesAgo: 3,
      items: [
        { name: "Kopi Tubruk Gayo", qty: 2, notes: "Tanpa gula" },
        { name: "Pisang Goreng", qty: 1, notes: "Ekstra gula aren" },
      ],
    },
    {
      orderNumber: "TR-1025",
      tableNumber: "Meja 8",
      customerName: "Sari",
      orderSource: "QR_SELF_ORDER",
      orderStatus: "BARU",
      paymentStatus: "UNPAID",
      method: null,
      minutesAgo: 2,
      items: [
        { name: "Es Kopi Susu Teras", qty: 2, notes: "Sedikit gula" },
        { name: "Tahu Bulat", qty: 1, notes: "" },
      ],
    },
  ];

  for (const spec of sampleOrders) {
    const created = new Date(now.getTime() - spec.minutesAgo * 60_000);
    const resolvedItems = spec.items
      .map((it) => {
        const menu = menuMap.get(it.name);
        if (!menu) return null;
        return {
          menuItemId: menu.id,
          itemName: menu.name,
          unitPrice: menu.price,
          quantity: it.qty,
          notes: it.notes || null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const subtotal = resolvedItems.reduce(
      (sum, item) => sum + item.unitPrice * item.quantity,
      0
    );
    const taxAmount = Math.round(subtotal * 0.11);
    const totalAmount = subtotal + taxAmount;

    const [createdOrder] = await db
      .insert(orders)
      .values({
        orderNumber: spec.orderNumber,
        tableNumber: spec.tableNumber,
        customerName: spec.customerName,
        orderSource: spec.orderSource,
        orderStatus: spec.orderStatus,
        paymentStatus: spec.paymentStatus,
        subtotal,
        taxAmount,
        totalAmount,
        createdAt: created,
        updatedAt: created,
      })
      .returning();

    await db.insert(orderItems).values(
      resolvedItems.map((it) => ({
        orderId: createdOrder.id,
        menuItemId: it.menuItemId,
        itemName: it.itemName,
        unitPrice: it.unitPrice,
        quantity: it.quantity,
        notes: it.notes,
      }))
    );

    if (spec.method) {
      const mdrFee = spec.method === "QRIS" ? calculateMdrFee(totalAmount) : 0;
      const gatewayRefId =
        spec.method === "QRIS"
          ? `QRIS-${spec.orderNumber}-${created.getTime()}`
          : `${spec.method}-${spec.orderNumber}`;
      const expiresAt = new Date(created.getTime() + 15 * 60_000);

      const [payment] = await db
        .insert(payments)
        .values({
          orderId: createdOrder.id,
          paymentMethod: spec.method,
          gatewayProvider:
            spec.method === "QRIS" ? "ANDROID_QRIS_LISTENER" : "MANUAL",
          gatewayRefId,
          qrisString: null,
          grossAmount: totalAmount,
          mdrFee,
          netAmount: totalAmount - mdrFee,
          cashReceived: spec.method === "CASH" ? Math.ceil(totalAmount / 50000) * 50000 : null,
          cashChange:
            spec.method === "CASH"
              ? Math.ceil(totalAmount / 50000) * 50000 - totalAmount
              : null,
          status: "SETTLED",
          expiresAt,
          settledAt: created,
          createdAt: created,
        })
        .returning();

      await db.insert(paymentAuditLogs).values({
        paymentId: payment.id,
        orderId: createdOrder.id,
        eventType:
          spec.method === "QRIS"
            ? "ANDROID_QRIS_SETTLED"
            : spec.method === "CASH"
              ? "CASH_CONFIRMED"
              : "DEBIT_CONFIRMED",
        actor:
          spec.method === "QRIS" ? "DEVICE:owner-qr-dudi" : "CASHIER:Syahrievl",
        rawPayload: {
          orderNumber: spec.orderNumber,
          method: spec.method,
          grossAmount: totalAmount,
          mdrFee,
          netAmount: totalAmount - mdrFee,
          seeded: true,
        },
        createdAt: created,
      });
    }
  }

  // Initial restock log sample
  const berasId = ingMap.get("Beras");
  const kopiRobustaId = ingMap.get("Kopi Robusta");
  if (berasId && kopiRobustaId) {
    await db.insert(stockMovements).values([
      {
        ingredientId: berasId,
        movementType: "RESTOCK",
        delta: 50,
        balanceAfter: 50,
        notes: "Stok awal pembukaan pagi",
      },
      {
        ingredientId: kopiRobustaId,
        movementType: "RESTOCK",
        delta: 40,
        balanceAfter: 40,
        notes: "Stok awal pembukaan pagi",
      },
    ]);
  }
}

async function seedInitialUsers() {
  const db = getDb();
  const existingUsers = await db.select({ total: count() }).from(users);
  if ((existingUsers[0]?.total ?? 0) > 0) {
    return;
  }

  await db.insert(users).values([
    {
      name: "Hendra Kusuma",
      username: "owner",
      email: "owner@terasrasa.id",
      role: "OWNER",
      passwordHash: bcrypt.hashSync("owner123", 10),
      isActive: true,
    },
    {
      name: "Rina Sari",
      username: "manager",
      email: "manager@terasrasa.id",
      role: "MANAGER",
      passwordHash: bcrypt.hashSync("manager123", 10),
      isActive: true,
    },
    {
      name: "Syahrievl",
      username: "syahrievl",
      email: "syahrievl@terasrasa.id",
      role: "CASHIER",
      pinHash: bcrypt.hashSync("1234", 10),
      isActive: true,
    },
    {
      name: "Dinda Putri",
      username: "kasir2",
      email: "dinda@terasrasa.id",
      role: "CASHIER",
      pinHash: bcrypt.hashSync("2468", 10),
      isActive: true,
    },
    {
      name: "Chef Adi",
      username: "dapur1",
      email: "dapur@terasrasa.id",
      role: "KITCHEN",
      pinHash: bcrypt.hashSync("1122", 10),
      isActive: true,
    },
    {
      name: "Budi Barista",
      username: "barista1",
      email: "barista@terasrasa.id",
      role: "KITCHEN",
      pinHash: bcrypt.hashSync("3344", 10),
      isActive: true,
    },
  ]);
}

export async function ensureDbReady(): Promise<void> {
  const state = getDbState();
  if (state.bootstrapped) return;
  if (state.bootstrapPromise) {
    await state.bootstrapPromise;
    return;
  }

  state.bootstrapPromise = (async () => {
    await runRawSql(DDL_SQL);
    await seedInitialData();
    await seedInitialUsers();
    state.bootstrapped = true;
  })();

  try {
    await state.bootstrapPromise;
  } finally {
    state.bootstrapPromise = undefined;
  }
}
