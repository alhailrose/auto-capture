# Grafana Auto-Capture

Program untuk capture otomatis dashboard Grafana dengan time range last 7 days.

## Quick Start

```bash
# 1. Install dependencies (hanya pertama kali)
npm install

# 2. Install Playwright browser (hanya pertama kali)
npx playwright install chromium
```

## Cara Menjalankan

### ⭐ Capture Berdasarkan Target List (RECOMMENDED)

```bash
# Capture sesuai daftar di target-dashboards.json
node src/capture.js --target
```

### Capture Folder Tertentu

```bash
# Capture folder GCP-Pelindo saja
node src/capture.js --folder "GCP-Pelindo"

# Capture multiple folders
node src/capture.js --folder "GCP-Pelindo,HUAWEI,OCI-ILCS"

# Capture multiple target folder spesific panel
node src/capture.js --target --folder "HUAWEI" --panels "CPU Usage,Memory Usage"

# Capture target folder with spesific panel and spesific time
node src/capture.js --target --folder "GCP-Pelindo" --panels "CPU Usage,Memory Usage" --from 2026-01-05 --to 2026-01-12


```

### Capture SEMUA Dashboard

```bash
node src/capture.js
```

### Discover (Lihat Daftar Semua Dashboard)

```bash
node src/capture.js --discover
```

## File Konfigurasi

| File                           | Fungsi                                |
| ------------------------------ | ------------------------------------- |
| `config.json`                | Credential Grafana & settings capture |
| `src/target-dashboards.json` | Daftar dashboard yang akan di-capture |
| `src/dashboards.json`        | Cache semua dashboard dari Grafana    |

## Output

Screenshots disimpan di folder `output/` dengan struktur per-folder:

```
output/
├── gcp_pelindo/
│   ├── k8s___back_office_2024-12-11.png
│   └── ...
├── huawei/
│   └── ...
└── ...
```

## Tips

1. **Edit target-dashboards.json** untuk menambah/hapus dashboard yang akan di-capture
2. **Jalankan headless** untuk production: ubah `headless: false` ke `true` di `capture.js`
3. **Tambah wait time** jika dashboard loading lama: edit `waitForPanels` di `config.json`
