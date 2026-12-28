<div align="center">
  <img src="./public/sunstar-logo.png" alt="SUNSTAR Logo" width="84" height="84" />
  <h1>SUNSTAR 比例控制器調校工具 · Proportional Controller WebApp</h1>
  <p>
    基於 <strong>React + TypeScript + Vite + Tailwind CSS + Web Serial API</strong> 開發的
    SUNSTAR SY-DPCA 系列單／雙組比例線圈控制器（RS-485 / Modbus RTU）網頁端監控、精靈引導調校與工廠離線 PWA 工具。
  </p>
</div>

---

## 支援機型與暫存器規格

| 機型分類 | 型號範例 | 暫存器位址範圍 | 說明 |
| --- | --- | --- | --- |
| **雙組比例控制器** | `SY-DPCA-P-2` / `SY-DPCA-C-2` | `0000H ~ 0027H`（40 筆） | 雙線圈獨立（MODE 2）、單輸出（MODE 1）、單訊號雙組連動（MODE 3，50% 中立點）與 PID 反饋控制 |
| **單組比例控制器** | `SY-DPCA-P-1` / `SY-DPCA-C-1` | `0000H ~ 000DH`（14 筆） | 單線圈比例輸出、致能開關、顯示模式、升／降時間、震顫頻率與指令死區 |

**預設 Modbus RTU 通訊規格**：8N1、預設鮑率 `19200 bps`（支援 `4800 / 9600 / 19200 / 38400 / 57600`）、預設位址 `1`、可用功能碼 `03h`（讀取）與 `06h`（寫入）。

---

## 核心功能與完成階段

### 階段一：Modbus RTU 通訊核心與工程測試（已完成）
- **瀏覽器原生 Web Serial API** 直連 USB-RS485 轉接器（免安裝額外 PC 端軟體或驅動外掛）。
- 純 TypeScript Modbus RTU 引擎（`CRC-16/MODBUS` 校驗、半雙工指令佇列、常駐背景讀取與滑動視窗訊框同步、逾時保護與重試機制）。
- `FC 0x03` 範圍讀取與即時解析、`FC 0x06` 單一暫存器寫入快捷填入與權限／範圍檢查，搭配可收合的 **RS-485 TX/RX Hex 原始封包監看列**。

### 階段二：完整參數調校與產線設定檔管理（已完成）
- 分頁式分類導航（系統與通訊／控制、A 組參數、B 組參數、PID 反饋、單組輸出參數、獨立工程讀寫分頁），各分頁即時顯示待寫入變更數與紅字錯誤警示，大大減少視窗捲動。
- 物理單位雙向換算（電流 `A`、時間 `s`、頻率 `Hz`、百分比 `%`）與嚴格防呆驗證（包含最小電流與最大電流至少 `0.10 A` 間距保護、`10 Hz` 步進驗證）。
- **統一「同步控制器參數」**：無變更時讀取全部最新值；有變更時安全排序寫入（避免因最小／最大電流寫入順序觸發裝置阻擋）後立即重讀驗證。
- JSON 設定檔匯出／匯入（檢查機型模式與數值合法性），並於 `localStorage` 自動記憶連線與操作偏好。

### 階段三：即時監控波形、拖曳靜態曲線與快速設定精靈（已完成）
- **即時監控區與三層精簡頂部吸附列**：
  - 監控輸出電流 (`mA`) 與輸入信號 (`%`) 固定 1 分鐘時間窗即時波形（暫停輪詢時以斜線區塊標記中斷區間），並支援匯出最近 1／3／5 分鐘 CSV。
  - 監控卡片內建 **雙滑桿輸出電流上下限調整** 與 **RS-485 485 指令即時控制滑桿（150ms 防抖）**。
  - 頁面往下捲動後，視窗上方平滑浮現三列等高精簡吸附列（標題列 ＋ 連線列 ＋ 含目前 MODE 標籤的監控列），隨時掌握即時電流並快速同步變更。
- **可拖曳靜態特性曲線（Static I/O Curve）**：
  - 完整支援 **MODE 1**（單組）、**MODE 2**（雙組獨立）與 **MODE 3**（單訊號雙組連動 50% 中立點）。
  - 直接拖曳起跳點與滿載點即時調整死區與最小／最大電流，虚線對比裝置現值、實線預覽草稿，並可記憶展開／收合狀態。
- **快速設定精靈（Quick Setup Wizard）**：
  - 依官方流程引導機型選擇、RS-485 連線基準同步、雙組 Mode 1/2/3 路由、排除衝突選項濾除、內嵌可拖曳曲線、變更摘要表確認與安全批次寫入。

### 階段四：三語系支援與無網路工廠離線 PWA（已完成）
- **繁體中文／简体中文／English** 即時切換，對照 SUNSTAR 中英文通訊說明書與型錄用詞（含 `document.title`、暫存器名稱／選項與 CSV 表頭）。
- **Offline-First PWA**：每次正式建置透過 Vite 插件自動產生帶 SHA-256 內容雜湊的 [sw.js](vite.config.ts)，初次連線開啟或安裝桌面版後，即使筆電進入**無網路工廠環境**亦可秒開並進行 Web Serial RS-485 調校。

---

## 系統需求與安全環境限制

- **瀏覽器**：桌面版 **Google Chrome** 或 **Microsoft Edge**（Chromium 核心支援 Web Serial API）
- **安全來源（Secure Context）**：瀏覽器規定 Web Serial API 與 PWA Service Worker 僅能於 **`https://...`** 或 **`http://localhost`** / **`http://127.0.0.1`** 運作；區網內使用 NAS 自架時建議搭配 Cloudflare Tunnel 或 NAS 反向代理 HTTPS（詳見 [DEPLOYMENT.md](./DEPLOYMENT.md)）。
- **硬體**：USB 轉 RS-485 轉接器（需先於作業系統安裝驅動）

---

## 專案結構

```text
dual-controller-webapp/
├── public/                    # 官方 SUNSTAR 品牌圖示、favicon、PWA icons、OG 縮圖與 manifest
├── src/
│   ├── components/            # 參數面板、靜態特性曲線、快速設定精靈、波形圖、雙頭滑桿、CSV 匯出
│   ├── i18n/                  # zh-TW / zh-CN / en 三語翻譯與官方暫存器字典
│   ├── modbus/                # Web Serial RTU 用戶端、CRC16、單／雙組暫存器定義與 JSON 設定檔驗證
│   ├── pwa/                   # Service Worker 與桌面安裝狀態 Hook
│   ├── App.tsx                # 主介面、三層頂部吸附列、即時監控與工程 0x03/0x06 測試
│   └── main.tsx               # 應用程式入口與 I18nProvider
├── .github/workflows/         # GitHub Pages 自動建置部署流程 (deploy.yml)
├── Dockerfile                 # 多階段建置 (node:22-alpine -> nginx:1.27-alpine)
├── docker-compose.yml         # Docker Compose 設定（已配置 Cloudflare Tunnel 外部網路）
├── nginx.conf                 # 針對 /sw.js 與 Cloudflare CDN 的快取規則
├── DEPLOYMENT.md              # QNAP Container Station + Cloudflare Tunnel 部署與更新指南
└── vite.config.ts             # Vite 設定與自動化離線 Precache SW 產生器
```

---

## 本地開發與建置指令

```bash
# 1. 安裝相依套件
npm install

# 2. 啟動本地開發伺服器 (http://localhost:5173)
npm run dev

# 3. 執行 TypeScript 檢查與正式版 PWA 建置 (產出至 dist/，含自動生成的 dist/sw.js)
npm run build

# 4. 本地預覽正式建置結果（驗證 PWA 安裝與離線快取）
npm run preview
```

---

## 部署方式

1. **QNAP NAS (Container Station) / Docker + Cloudflare Tunnel（推薦內網／工廠自架）**
   - 完整 SSH / 網頁介面部署步驟與 `cloudflared` 串接方式請參閱：[DEPLOYMENT.md](./DEPLOYMENT.md)。
2. **GitHub Pages**
   - 已內建 [.github/workflows/deploy.yml](./.github/workflows/deploy.yml)，於儲存庫 `Settings -> Pages -> Source` 選擇 **GitHub Actions** 即可於每次推送 `main` 時自動部署。
