# TERAS RASA — Warisan Nusantara

Sistem Pengelolaan Kafe Terpadu (**Customer Self-Order QR**, **POS Kasir Offline-First**, **KDS Dapur & Barista Real-time**, **Inventaris Berbasis Resep**, **RBAC Internal**, serta **Audit Pembayaran QRIS Zero-Discrepancy**).

> Baca panduan lengkap visi, desain UI *Heritage Veranda*, dan arsitektur teknologi di [docs/GUIDELINE_APLIKASI_TERAS_RASA.md](docs/GUIDELINE_APLIKASI_TERAS_RASA.md).

---

## Ringkasan Cepat

### Menjalankan Lokal
1. Salin konfigurasi environment:
   ```bash
   cp .env.example .env
   ```
   *(Biarkan `DATABASE_URL` kosong untuk langsung memakai embedded PostgreSQL `PGlite`, atau isi URL PostgreSQL **Supabase/Neon**.)*
2. Jalankan aplikasi:
   ```bash
   npm install
   npm run dev
   ```
3. Buka `http://localhost:3000`.

### Verifikasi & Pengujian
```bash
npm run typecheck
npm run lint
npm run build
npm run test:e2e
```

### Alur GitHub Deployment (3 Environment)
* **`develop` (Developing):** Pengembangan harian — memicu CI check (`typecheck`, `lint`, `build`, `test:e2e`).
* **`staging` (Testing / QA):** Pengujian dengan database staging & **Midtrans/Xendit Sandbox** — memicu CI + *Deploy Staging* (`.github/workflows/deploy-staging.yml`).
* **`main` (Production):** Rilis resmi kafe — memicu CI gate + *Deploy Production* (`.github/workflows/deploy-production.yml`).
