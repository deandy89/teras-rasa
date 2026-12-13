# TERAS RASA — Warisan Nusantara (v0.1)

Sistem Pengelolaan Kafe Terpadu (**Customer Self-Order QR**, **POS Kasir Offline-First**, **KDS Dapur & Barista Real-time**, **Inventaris Berbasis Resep**, **RBAC Internal**, serta **Teras Rasa QRIS Listener** dengan verifikasi kriptografis HMAC-SHA256 & **QR Pairing**).

> Baca panduan lengkap visi, desain UI *Heritage Veranda*, dan arsitektur teknologi di [docs/GUIDELINE_APLIKASI_TERAS_RASA.md](docs/GUIDELINE_APLIKASI_TERAS_RASA.md).

---

## Ringkasan Cepat

### Menjalankan Lokal
1. Salin konfigurasi environment:
   ```bash
   cp .env.example .env
   ```
   *(Di lokal: `DATABASE_URL` boleh dikosongkan untuk memakai embedded PostgreSQL `PGlite`, dan setel `NEXT_PUBLIC_APP_URL=http://localhost:3000`.)*
2. Jalankan aplikasi:
   ```bash
   npm install
   npm run dev
   ```
3. Buka `http://localhost:3000`.

### Variabel Environment (Production v0.1)
* **Wajib:** `DATABASE_URL`, `AUTH_SESSION_SECRET`, `NEXT_PUBLIC_APP_URL`
* **Opsional:** `QRIS_STATIC_PAYLOAD` (kosongkan bila memakai standee QRIS fisik kasir/meja), `SEED_DEMO_DATA` (jangan set `"1"` di production)

### Verifikasi & Pengujian
```bash
npx next typegen
npm run typecheck
npm run lint
npm run build
npm run test:e2e
```

### Alur GitHub Deployment (3 Environment)
* **`develop` (Developing):** Pengembangan harian — memicu CI check (`typecheck`, `lint`, `build`, `test:e2e`).
* **`staging` (Testing / QA):** Pengujian terpadu dengan database staging & **Teras Rasa QRIS Listener** — memicu CI + *Deploy Staging* (`.github/workflows/deploy-staging.yml`).
* **`main` (Production):** Rilis resmi kafe v0.1 — memicu CI gate + *Deploy Production* (`.github/workflows/deploy-production.yml`).
