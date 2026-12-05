# Panduan Lengkap Aplikasi — **TERAS RASA: Warisan Nusantara**

Dokumen ini merangkum **visi produk**, **sistem desain & antarmuka (UI/UX)**, **arsitektur teknologi (*tech stack*)**, **keamanan RBAC & *Zero-Discrepancy QRIS***, hingga **alur deployment GitHub (`develop` → `staging` → `main`)**.

---

## 1. Visi & Identitas Merek (*Heritage Veranda*)

### Visi Produk
**TERAS RASA — *Warisan Nusantara*** dibangun untuk menghadirkan kehangatan beranda rumah klasik Nusantara ke dalam sistem operasional kafe yang cepat, akurat, dan tahan gangguan jaringan. Setiap titik sentuh—mulai dari tamu memindai QR di meja, kasir memvalidasi transaksi, barista/dapur meracik pesanan tanpa kertas (*paperless*), hingga pemilik kafe mengaudit kas harian—terhubung dalam satu alur tunggal tanpa celah selisih uang (*zero-discrepancy*).

### Prinsip Operasional
1. **Tanpa Hambatan bagi Pelanggan:** Tamu cukup memindai QR meja untuk langsung memilih menu, memberi catatan racikan, dan membayar tanpa registrasi akun.
2. **Kecepatan Kasir & Ketahanan Offline:** Antarmuka kasir ringan (`60fps`) di tablet spesifikasi rendah dan tetap mencatat transaksi tunai/debit di IndexedDB saat koneksi internet terputus.
3. **Kepatuhan Keuangan & Audit Ketat:** Pembayaran QRIS tidak dapat ditandai lunas secara manual oleh browser—status lunas hanya berubah lewat *webhook* terverifikasi kriptografi dari Payment Gateway.
4. **Kontrol Internal Penuh oleh Owner:** Tanpa ketergantungan OAuth pihak ketiga; seluruh akses staf dan PIN tablet dikelola penuh secara internal oleh Owner.

---

## 2. Sistem Desain & Arsitektur Antarmuka (UI/UX)

### A. Palet Warna (*Heritage Veranda Design Tokens*)
Didefinisikan pada `src/app/globals.css`:

| Token CSS | Nama Warna | Hex | Peran Visual |
| :--- | :--- | :--- | :--- |
| `--bg-primary` | **Warm Sand** | `#F5EFE6` | Latar belakang utama aplikasi yang lembut untuk *shift* panjang |
| `--bg-surface` | **Warm Cream** | `#FAF6F0` | Permukaan kartu menu, panel keranjang, tiket KDS, dan modal |
| `--text-primary` | **Dark Roasted Coffee** | `#3B281E` | Teks utama, *header* navigasi, *sidebar* admin, dan angka transaksi |
| `--accent-primary` | **Muted Brass** | `#B0894C` | Tombol CTA utama, tab aktif, garis *roster*, dan ornamen sudut |
| `--status-success` | **Sage Leaf** | `#2E6F40` | Status lunas (`SETTLED`), pesanan siap saji, stok aman |
| `--status-warning` | **Spiced Amber** | `#C87D28` | Pesanan baru, proses racik, peringatan stok menipis |
| `--status-danger` | **Terracotta Red** | `#B83A2D` | Stok habis, pembatalan/*void*, tiket KDS melewati batas waktu SLA |

### B. Tipografi & Ornamen
* **Editorial Serif (`Cormorant Garamond`):** Digunakan untuk identitas **TERAS RASA**, judul halaman, kode meja (`Meja 12`, `T-04`), dan penomoran pesanan.
* **UI Sans-Serif (`Plus Jakarta Sans` + `tabular-nums`):** Digunakan pada nominal Rupiah, kuantitas, kalkulator kembalian, dan tabel laporan agar angka selalu sejajar.
* **Komponen Ornamen (`src/components/heritage/HeritageUI.tsx`):** Sudut bingkai Nusantara (`CornerOrnaments`), pemisah kisi *roster* (`RosterDivider`), dan tanpa efek *blur* berat demi performa optimal di tablet lama.

### C. Peta Layar & Modul Aplikasi

| Rute | Modul & Target Perangkat | Fungsi Utama UI |
| :--- | :--- | :--- |
| `/` | Portal Beranda | Menampilkan logo resmi, tautan cepat ke seluruh modul, pintu masuk **Role Gate Staf**, dan pintasan QR `Meja 1–12`. |
| `/gate` | Role Gate Staf | Pemilih peran (`Kasir`, `Dapur/Bar`, `Manager`, `Owner`), **Numeric PIN Pad 4–6 digit** untuk tablet operasional, dan login kredensial untuk Manager/Owner. |
| `/order/[tableCode]` | Customer Self-Order (HP/Tablet) | *Header* Dark Coffee dengan identitas meja terkunci (`QR Aktif`), filter kategori (*Kopi Nusantara, Teh & Rempah, Kudapan Teras, Makanan Utama*), kustomisasi catatan item, bilah ringkasan melayang, serta *checkout* **QRIS Dinamis** atau **Bayar di Kasir** dengan pelacak status *real-time*. |
| `/pos` | POS Kasir (Tablet/Desktop) | Kisi menu 5 kolom + *toggle* stok tersedia, panel order kanan berlatar Dark Coffee dengan kalkulasi **Subtotal + PPN 11%**, laci *System Alerts* (pesanan QR meja masuk & stok menipis), metode **Tunai / QRIS / Debit**, cetak thermal 80mm / **WebUSB & Web Bluetooth ESC/POS**, antrean *offline*, dan modal **Buka/Tutup Shift**. |
| `/kds` | KDS Dapur & Barista (Monitor/Tablet) | Papan Kanban 4 tahap (**BARU → DIPROSES → SIAP SAJI → SELESAI**), *timer badge* SLA otomatis (`<5m`, `5–10m` amber, `>10m` merah), bel notifikasi tiket masuk via SSE, dan sorotan catatan racikan. |
| `/admin` | Dashboard Manager & Owner (Desktop) | *Sidebar* Dark Coffee dengan 6 tab: **Dashboard** (4 KPI, grafik `Penjualan Tiap Jam`, `Menu Terlaris`, `Peringatan Stok`), **Menu & Resep**, **Stok Bahan**, **Audit QRIS & Keuangan** (lengkap dengan panel *Gateway Config* khusus Owner & aksi *Void*), **Meja & QR** (generator QR + cetak), dan **User & PIN Staf** (khusus Owner). |
| `/admin/users-pin` | Manajemen User & PIN (Owner) | Halaman penuh pengelolaan akun internal staf, reset PIN/password, buka kunci PIN, *instant offboarding*, dan inspeksi `access_audit_logs`. |

---

## 3. Arsitektur Teknologi (*Tech Stack*)

### A. Ringkasan Lapisan Teknologi
* **Frontend & Full-stack Framework:** Next.js 15 (App Router) + React 19 + TypeScript + Tailwind CSS v4 + PWA (`manifest.json` & `sw.js`).
* **Offline-First & State:** **Zustand** (`src/store/useCartStore.ts`) + **Dexie.js / IndexedDB** (`src/lib/offline-db.ts`) untuk menyimpan katalog menu secara lokal dan mengantrekan transaksi kasir saat Wi-Fi terputus (`/api/pos/sync`).
* **Real-time Engine:** **Server-Sent Events (SSE)** melalui `/api/events` (`src/lib/events.ts`) yang langsung menyinkronkan pembayaran lunas ke KDS dan melacak status pesanan pelanggan (dengan isolasi sesi meja).
* **Database & ORM:** **PostgreSQL + Drizzle ORM** (`src/db/schema.ts`, `src/db/index.ts`, `src/db/bootstrap.ts`):
  * **Mode Lokal / Standalone:** Jika `DATABASE_URL` kosong, otomatis menjalankan PostgreSQL tertanam **PGlite** di `.data/teras-rasa-pg` tanpa memerlukan Docker atau instalasi PostgreSQL terpisah.
  * **Mode Cloud (Supabase / Neon):** Mengisi `DATABASE_URL` otomatis beralih ke koneksi `pg.Pool` ber-SSL.
* **Payment Gateway & Audit QRIS:** `src/lib/payment-gateway.ts`, `src/lib/qris.ts`, `src/app/api/webhooks/qris/route.ts`:
  * Mendukung **iPaymu API v2 Direct Payment QRIS** (`POST /api/v2/payment/direct` dengan `paymentMethod: "qris"`, `paymentChannel: "qris"`), verifikasi *callback* `X-Signature` HMAC-SHA256 maupun verifikasi *server-to-server* ke `/api/v2/transaction`, serta **Local Simulator** untuk pengujian lokal tanpa kunci merchant.
  * Validasi kecocokan nominal tagihan (`WEBHOOK_AMOUNT_MISMATCH`), proteksi *idempotency*, pemotongan stok bahan baku otomatis berbasis resep (`src/lib/inventory.ts`), dan pencatatan *append-only* pada `payment_audit_logs`.

### B. Alur Data End-to-End (Mermaid)

```mermaid
flowchart LR
  C["Customer QR (/order/meja-12)"] -->|QRIS Dinamis| GW["iPaymu API v2 (QRIS)"]
  C -->|Bayar di Kasir| POS["POS Kasir (/pos)"]
  GW -->|Callback / Inquiry| WH["/api/webhooks/qris"]
  POS -->|Tunai / Debit / Offline Sync| DB[("PostgreSQL + Drizzle")]
  WH -->|Idempotent Settle + Audit + Deduct Stok| DB
  DB -->|Broadcast SSE /api/events| KDS["KDS Dapur & Barista (/kds)"]
  DB -->|KPI, Resep, Stok, Audit| ADM["Dashboard Admin (/admin)"]
```

### C. Skema Database (15 Tabel)
1. **Operasional & Transaksi:** `cafe_tables`, `categories`, `menu_items`, `ingredients`, `menu_recipes`, `stock_movements`, `orders`, `order_items`.
2. **Keuangan & Rekonsiliasi:** `payments`, `payment_audit_logs` (*append-only*), `cashier_shifts`.
3. **RBAC, Sesi & Keamanan:** `users`, `staff_sessions`, `table_guest_sessions`, `access_audit_logs` (*append-only*).

### D. Matriks Keamanan & RBAC (`src/types/rbac.ts` & `src/middleware.ts`)
* `CUSTOMER`: Sesi `HttpOnly` `teras_table_session` terikat ke `tableCode` (tanpa daftar/login); tidak dapat membaca atau memesan atas nama meja lain.
* `CASHIER`: Login via **PIN Pad 4–6 digit**; hanya diizinkan di `/pos` dan API kasir/shift.
* `KITCHEN`: Login via **PIN Pad 4–6 digit**; hanya diizinkan di `/kds` untuk memajukan tiket (`BARU → DIPROSES → SIAP_SAJI → SELESAI`), tanpa hak melakukan *void/batal*.
* `MANAGER`: Login via **Username/Email + Password**; mengelola menu, resep, stok, meja QR, dan laporan harian, namun dibatasi dari log audit mentah QRIS dan manajemen akun staf.
* `OWNER`: Akses penuh seluruh sistem termasuk `Audit QRIS & Keuangan`, `Konfigurasi Gateway`, `Void/Refund Teraudit`, dan `Manajemen User & PIN Staf` beserta **Instant Offboarding** (pencabutan sesi seketika).

---

## 4. Alur GitHub Deployment & Konfigurasi Environment

### A. Pembagian Branch Repository
Repository dirancang dengan 3 lingkungan terpisah:

| Branch | Lingkungan | Tujuan | Workflow GitHub Actions |
| :--- | :--- | :--- | :--- |
| `develop` | **Developing** | Pengembangan fitur harian, pengujian lokal (*PGlite* + `LOCAL_SIMULATOR`). | `.github/workflows/ci-developing-and-testing.yml` |
| `staging` | **Testing / QA** | Uji coba terpadu (*Supabase/Neon Staging DB* + *Midtrans/Xendit Sandbox*). | `ci-developing-and-testing.yml` + `deploy-staging.yml` |
| `main` | **Production** | Rilis operasional resmi kafe (*Production DB* + *Production Gateway*). | `.github/workflows/deploy-production.yml` |

### B. Daftar Kunci `.env` & GitHub Secrets
Salin `.env.example` ke `.env` untuk lokal, atau pasang pada **Vercel Environment Variables** (Preview untuk `staging`, Production untuk `main`):

* `DATABASE_URL` — Connection string PostgreSQL dari **Neon** atau **Supabase** (kosongkan di lokal untuk *PGlite*).
* `QRIS_PROVIDER` — `IPAYMU` atau `LOCAL_SIMULATOR` (otomatis mendeteksi `IPAYMU` jika `IPAYMU_VA` dan `IPAYMU_API_KEY` diisi).
* `QRIS_ENV` — `sandbox` (`https://sandbox.ipaymu.com`) atau `production` (`https://my.ipaymu.com`).
* `IPAYMU_VA` & `IPAYMU_API_KEY` — Virtual Account & API Key dari Dashboard **iPaymu**.
* `QRIS_WEBHOOK_SECRET` & `AUTH_SESSION_SECRET` — String acak rahasia untuk verifikasi simulator & penandatanganan sesi `HttpOnly`.
* `NEXT_PUBLIC_APP_URL` — Domain publik aktif (misal `https://teras-rasa-phi.vercel.app`) agar `notifyUrl` iPaymu `/api/webhooks/qris` dan QR meja mengarah ke domain yang benar.

Untuk mengaktifkan auto-deploy GitHub Actions ke Vercel, tambahkan pada **GitHub Repository Settings**:
* **Secrets:** `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`
* **Variables:** `ENABLE_VERCEL_DEPLOY` = `true`
