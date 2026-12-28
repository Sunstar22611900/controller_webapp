# QNAP NAS (Container Station) + Cloudflare Tunnel 部署指南

本文件說明如何將 **SUNSTAR 比例閥放大器調校工具（PWA）** 部署至 QNAP NAS Docker 環境，並串接既有的 `cloudflared` 容器透過 HTTPS 對外提供服務，確保筆電於有網路環境安裝離線版後，可帶往無網路工廠離線啟動並使用 Web Serial 連線。

---

## 一、架構說明與前置條件

- **為何需要 HTTPS（Cloudflare Tunnel）？**
  Chrome / Edge 規定 **Web Serial API**（USB 轉 RS-485 序列埠）與 **PWA Service Worker 離線快取** 只能在安全來源（`https://...` 或 `http://localhost:...`）啟用；若直接用區網純 HTTP（例如 `http://192.168.x.x:8088`），瀏覽器會停用序列埠與離線安裝功能。
- **架構概要**：
  `使用者瀏覽器 (HTTPS)` → `Cloudflare Tunnel` → `cloudflared 容器` → `ocr-cloudflared_default 內部網路` → `sunstar-controller-webapp:80 (Nginx)`
- **專案內建部署檔案**：
  - `.dockerignore`：排除 `node_modules`、`dist`、`.git`、`.github` 等非建置必要目錄。
  - `Dockerfile`：兩階段建置（`node:22-alpine` 執行 `npm ci && npm run build` → `nginx:1.27-alpine` 託管 `dist/`）。
  - `nginx.conf`：設定 `/sw.js` 為 `Cache-Control: no-cache, no-store, must-revalidate`（避免 Cloudflare 或瀏覽器快取舊版 Service Worker）、`/manifest.webmanifest`（`application/manifest+json`）與 `/index.html` 設 `no-cache`，`/assets/` 設長效快取並啟用 gzip。
  - `docker-compose.yml`：定義 `sunstar-webapp` 服務（容器名稱 `sunstar-controller-webapp`、宿主埠預設 `WEBAPP_PORT:-8088` 對應容器 `80`、加入外部 Docker 網路 `ocr-cloudflared_default`）。

---

## 二、QNAP NAS 部署方式（二選一）

### 方式 A：透過 SSH + Docker Compose 建置啟動（最推薦）

> QNAP Container Station 網頁端的 YAML 編輯器不支援本機 `build: .`，建議用 SSH 執行一次 `docker compose`；啟動後容器一樣會出現在 Container Station 介面中管理。

1. 在 QNAP 建立目錄（例如 `/share/Container/dual-controller-webapp`），上傳專案或使用 `git clone` 下載專案：
   ```bash
   cd /share/Container
   git clone https://github.com/Sunstar22611900/controller_webapp.git dual-controller-webapp
   cd dual-controller-webapp
   ```
2. 建置並啟動容器：
   ```bash
   docker compose up -d --build
   ```
   *(若舊版 QTS 沒有 `docker compose` 子指令，可改用 `docker-compose up -d --build`；如需修改宿主埠，可設定環境變數 `WEBAPP_PORT`，預設為 `8088`。)*
3. 確認 **Container Station → 容器** 中出現 `sunstar-controller-webapp` 且為運行狀態。
4. **日後更新版本**：
   ```bash
   cd /share/Container/dual-controller-webapp
   git pull
   docker compose up -d --build
   ```

---

### 方式 B：純 QNAP Container Station 網頁介面啟動（免 SSH）

若不想開啟 NAS SSH，可先在本機電腦編譯好 `dist/`，再直接掛載進官方 `nginx:1.27-alpine` 容器：

1. 在開發電腦執行編譯：
   ```bash
   npm run build
   ```
2. 透過 QNAP **File Station** 建立 `/share/Container/sunstar-webapp/`，將編譯產出的整個 `dist/` 資料夾與專案根目錄的 `nginx.conf` 上傳進去，目錄結構如下：
   - `/share/Container/sunstar-webapp/dist/`
   - `/share/Container/sunstar-webapp/nginx.conf`
3. 開啟 **Container Station → 應用程式（Applications）→ 建立（Create）**，名稱填 `sunstar-webapp`，貼上以下 YAML（請依實際路徑調整）：
   ```yaml
   services:
     sunstar-webapp:
       image: nginx:1.27-alpine
       container_name: sunstar-controller-webapp
       restart: unless-stopped
       ports:
         - "8088:80"
       volumes:
         - /share/Container/sunstar-webapp/dist:/usr/share/nginx/html:ro
         - /share/Container/sunstar-webapp/nginx.conf:/etc/nginx/conf.d/default.conf:ro
       networks:
         - tunnel_net

   networks:
     tunnel_net:
       external: true
       name: ocr-cloudflared_default
   ```
4. 點擊 **驗證** → **建立** 完成啟動。
5. **日後更新版本**：在本機執行 `npm run build` 後，直接把新的 `dist/` 覆蓋上傳至 `/share/Container/sunstar-webapp/dist/` 即可生效。

---

## 三、串接既有的 Cloudflare Tunnel Docker

1. 確認目標容器 `sunstar-controller-webapp` 與現有 `cloudflared` 容器皆位於同一個外部 Docker 網路（本機環境為 `ocr-cloudflared_default`）。
   *(註：若是既有容器事後補接網路，可於 NAS 執行 `docker network connect ocr-cloudflared_default sunstar-controller-webapp` 進行檢查或即時連線，但建議仍寫入上述 YAML 以確保重啟後維持連線。)*
2. 前往 **Cloudflare Zero Trust Dashboard → Networks → Tunnels**，選擇現有 Tunnel 並進入 **Public Hostname → Add a public hostname**。
3. 設定子網域後，**Service** 欄位依下列規格填寫：
   - **Type**：`HTTP`
   - **URL**：`sunstar-controller-webapp:80`
4. **注意事項**：
   - 請務必填寫容器內部 Nginx 監聽埠 **`:80`**，**不要** 填 `:8088`（`8088` 僅供 NAS 宿主機外部連線使用）。
   - **不要** 填 `localhost` 或 `127.0.0.1`（在 `cloudflared` 容器內部 `localhost` 指向它自身，無法連到 Nginx 容器）。
   - 因 `nginx.conf` 已對 `/sw.js` 加上 `Cache-Control: no-cache, no-store, must-revalidate`，Cloudflare CDN 不會快取舊版 Service Worker，未來部署新版後客戶端可即時偵測更新。

---

## 四、上線與工廠離線安裝驗證

1. 使用工廠筆電上的 **Chrome** 或 **Edge**（有網路狀態）開啟 Cloudflare Tunnel 提供的 `https://...` 網址。
2. 確認頁首右上角依序顯示：
   - **Web Serial 可用**
   - **離線快取就緒**
   - **安裝離線版** 按鈕
3. 點擊 **「安裝離線版」** 將 App 安裝至桌面／開始功能表。
4. 測試斷開筆電網路（Wi-Fi／有線網路皆關閉），直接從桌面圖示開啟 App，確認頁首顯示 **「離線模式」** 且可正常透過 USB 轉 RS-485 連線調校放大器。
5. 日後若伺服器端有更新版本，筆電連回網路並開啟 App 時，頁首會自動提示 **「有新版本 · 更新」**，點擊後即可升級快取（若當時正處於序列埠連線中會先彈出二次確認，避免意外中斷監控或寫入）。
