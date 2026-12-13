# Panduan Lengkap Aplikasi — **TERAS RASA: Warisan Nusantara**

Dokumen ini merangkum **visi produk**, **sistem desain & antarmuka (UI/UX)**, **arsitektur teknologi (*tech stack*)**, **keamanan RBAC & *Zero-Discrepancy QRIS***, hingga **alur deployment GitHub (`develop` → `staging` → `main`)**.

---

## 1. Visi & Identitas Merek (*Heritage Veranda*)

### Visi Produk
**TERAS RASA — *Warisan Nusantara*** dibangun untuk menghadirkan kehangatan beranda rumah klasik Nusantara ke dalam sistem operasional kafe yang cepat, akurat, dan tahan gangguan jaringan. Setiap titik sentuh—mulai dari tamu memindai QR di meja, kasir memvalidasi transaksi, barista/dapur meracik pesanan tanpa kertas (*paperless*), hingga pemilik kafe mengaudit kas harian—terhubung dalam satu alur tunggal tanpa celah selisih uang (*zero-discrepancy*).

### Prinsip Operasional
1. **Tanpa Hambatan bagi Pelanggan:** Tamu cukup memindai QR meja untuk langsung memilih menu, memberi catatan racikan, dan membayar tanpa registrasi akun.
2. **Kecepatan Kasir & Ketahanan Offline:** Antarmuka kasir ringan (`60fps`) di tablet spesifikasi rendah dan tetap mencatat transaksi tunai/debit di IndexedDB saat koneksi internet terputus.
3. **Kepatuhan Keuangan & Audit Ketat:** Pembayaran QRIS tidak dapat ditandai lunas secara manual oleh browser—status lunas hanya berubah lewat sinyal terverifikasi kriptografis HMAC-SHA256 dari perangkat **Teras Rasa QRIS Listener** yang terdaftar.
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
| `/order/[tableCode]` | Customer Self-Order (HP/Tablet) | *Header* Dark Coffee dengan identitas meja terkunci (`QR Aktif`), filter kategori (*Kopi Nusantara, Teh & Rempah, Kudapan Teras, Makanan Utama*), kustomisasi catatan item, bilah ringkasan melayang, serta *checkout* **QRIS** (verifikasi otomatis via QRIS Listener) atau **Bayar di Kasir** dengan pelacak status *real-time*. |
| `/pos` | POS Kasir (Tablet/Desktop) | Kisi menu 5 kolom + *toggle* stok tersedia, panel order kanan berlatar Dark Coffee dengan kalkulasi **Subtotal + PPN 11%**, laci *System Alerts* (pesanan QR meja masuk, sinyal QRIS Listener & stok menipis), metode **Tunai / QRIS / Debit**, cetak thermal 80mm / **WebUSB & Web Bluetooth ESC/POS**, antrean *offline*, dan modal **Buka/Tutup Shift**. |
| `/kds` | KDS Dapur & Barista (Monitor/Tablet) | Papan Kanban 4 tahap (**BARU → DIPROSES → SIAP SAJI → SELESAI**), *timer badge* SLA otomatis (`<5m`, `5–10m` amber, `>10m` merah), bel notifikasi tiket masuk via SSE, dan sorotan catatan racikan. |
| `/admin` | Dashboard Manager & Owner (Desktop) | *Sidebar* Dark Coffee dengan 6 tab: **Dashboard** (4 KPI, grafik `Penjualan Tiap Jam`, `Menu Terlaris`, `Peringatan Stok`), **Menu & Resep**, **Stok Bahan**, **Audit QRIS & Keuangan** (lengkap dengan panel **Teras Rasa QRIS Listener Bridge** khusus Owner, log sinyal `MATCHED`/`UNMATCHED`, & aksi *Void*), **Meja & QR** (generator QR + cetak), dan **User & PIN Staf** (khusus Owner). |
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
* **Teras Rasa QRIS Listener & Audit QRIS:** `src/lib/qris-listener.ts`, `src/lib/qris.ts`, `src/app/api/payments/qris-signal/route.ts`, `src/app/api/admin/listener-devices/route.ts`:
  * Verifikasi request perangkat Android (`X-Device-ID`, `X-Timestamp` toleransi ±300 detik, dan `X-Signature` HMAC-SHA256 `crypto.timingSafeEqual`), pencocokan tagihan `PENDING_QRIS` secara otomatis/eksplisit, log sinyal idempoten (`qris_signal_logs`: `MATCHED`, `UNMATCHED`, `AMBIGUOUS`, `AMOUNT_MISMATCH`, `IGNORED`), pemotongan stok bahan baku otomatis berbasis resep (`src/lib/inventory.ts`), dan pencatatan *append-only* pada `payment_audit_logs`.

### B. Alur Data End-to-End (Mermaid)

```mermaid
flowchart LR
  C["Customer QR (/order/meja-12)"] -->|Checkout QRIS| DB[("PostgreSQL + Drizzle")]
  C -->|Bayar di Kasir| POS["POS Kasir (/pos)"]
  AND["Android Teras Rasa QRIS Listener"] -->|HMAC-SHA256| SIG["/api/payments/qris-signal"]
  POS -->|Tunai / Debit / Offline Sync| DB
  SIG -->|Idempotent Match + Settle + Audit + Deduct Stok| DB
  DB -->|Broadcast SSE /api/events| KDS["KDS Dapur & Barista (/kds)"]
  DB -->|KPI, Resep, Stok, Audit & Log Sinyal| ADM["Dashboard Admin (/admin)"]
```

### C. Skema Database (17 Tabel)
1. **Operasional & Transaksi:** `cafe_tables`, `categories`, `menu_items`, `ingredients`, `menu_recipes`, `stock_movements`, `orders`, `order_items`.
2. **Keuangan, QRIS Listener & Rekonsiliasi:** `payments`, `payment_audit_logs` (*append-only*), `cashier_shifts`, `qris_listener_devices`, `qris_signal_logs`.
3. **RBAC, Sesi & Keamanan:** `users`, `staff_sessions`, `table_guest_sessions`, `access_audit_logs` (*append-only*).

### D. Matriks Keamanan & RBAC (`src/types/rbac.ts` & `src/middleware.ts`)
* `CUSTOMER`: Sesi `HttpOnly` `teras_table_session` terikat ke `tableCode` (tanpa daftar/login); tidak dapat membaca atau memesan atas nama meja lain.
* `CASHIER`: Login via **PIN Pad 4–6 digit**; hanya diizinkan di `/pos` dan API kasir/shift/sinyal QRIS baca-saja.
* `KITCHEN`: Login via **PIN Pad 4–6 digit**; hanya diizinkan di `/kds` untuk memajukan tiket (`BARU → DIPROSES → SIAP_SAJI → SELESAI`), tanpa hak melakukan *void/batal*.
* `MANAGER`: Login via **Username/Email + Password**; mengelola menu, resep, stok, meja QR, dan laporan harian, namun dibatasi dari log audit mentah QRIS dan manajemen akun staf.
* `OWNER`: Akses penuh seluruh sistem termasuk `Audit QRIS & Keuangan`, `Manajemen Device QRIS Listener`, `Void/Refund Teraudit`, dan `Manajemen User & PIN Staf` beserta **Instant Offboarding** (pencabutan sesi seketika).

---

## 4. Alur GitHub Deployment & Konfigurasi Environment (v0.1)

### A. Pembagian Branch Repository
Repository dirancang dengan 3 lingkungan terpisah:

| Branch | Lingkungan | Tujuan | Workflow GitHub Actions |
| :--- | :--- | :--- | :--- |
| `develop` | **Developing** | Pengembangan fitur harian & pengujian lokal (*PGlite*). | `.github/workflows/ci-developing-and-testing.yml` |
| `staging` | **Testing / QA** | Uji coba terpadu (*Neon Staging DB* + *QRIS Listener*). | `ci-developing-and-testing.yml` + `deploy-staging.yml` |
| `main` | **Production** | Rilis operasional resmi kafe v0.1 (*Production DB* + *QRIS Listener*). | `.github/workflows/deploy-production.yml` |

### B. Daftar Kunci `.env` & GitHub Secrets (Go-Live Production v0.1)
Salin `.env.example` ke `.env` untuk lokal, atau pasang pada **Vercel Environment Variables** (Preview untuk `staging`, Production untuk `main`):

#### Variabel Wajib untuk Production
* `DATABASE_URL` — Connection string PostgreSQL dari **Neon** atau **Supabase** dengan SSL (`sslmode=require`). *(Kosongkan di lokal saja bila memakai PGlite.)*
* `AUTH_SESSION_SECRET` — String acak panjang minimal 32 karakter untuk penandatanganan cookie sesi `HttpOnly` RBAC.
* `NEXT_PUBLIC_APP_URL` — Domain publik aktif tanpa slash akhir (misal `https://teras-rasa-phi.vercel.app`) untuk QR Self-Order Meja dan payload **QR Pairing** Android Listener.

#### Variabel Opsional
* `QRIS_STATIC_PAYLOAD` *(opsional)* — Payload string QRIS statis resmi outlet bila ingin menampilkan kode QR langsung di modal checkout. Jika kosong, modal menampilkan instruksi nominal tepat untuk standee QRIS fisik di kasir/meja.
* `SEED_DEMO_DATA` *(opsional)* — Isi `"1"` **hanya** untuk database uji coba kosong bila memerlukan order/shift contoh; pastikan kosong atau `"0"` di Production agar pembukuan mulai bersih.

#### Fitur Pairing Perangkat (`Owner Only`)
* Pada `/admin` → tab **Audit QRIS & Keuangan** → panel **Teras Rasa QRIS Listener (Owner · v0.1)**, Owner dapat mendaftarkan `deviceId` Android (misalnya `owner-qr-dudi`) lalu menekan **`QR Pairing`** (`POST /api/admin/listener-devices/pairing`) untuk memindai JSON konfigurasi + `secretKey` langsung ke aplikasi Android tanpa mengetik manual.

Untuk mengaktifkan auto-deploy GitHub Actions ke Vercel, tambahkan pada **GitHub Repository Settings**:
* **Secrets:** `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`
* **Variables:** `ENABLE_VERCEL_DEPLOY` = `true`
