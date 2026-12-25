# SUNSTAR Modbus RTU WebApp

使用 **React + TypeScript + Vite + Tailwind CSS + Web Serial API** 開發的 SUNSTAR SY-DPCA 系列雙／單比例線圈控制器網頁端監控與調參軟體。

## 目前進度：階段一（硬體通訊 POC）

- 透過瀏覽器原生 **Web Serial API** 直連 USB-RS485 轉接器（8N1，4800~57600 bps）
- 內建純 TypeScript Modbus RTU 協定引擎（CRC-16/MODBUS 校驗、半雙工指令佇列、斷幀組包與逾時保護）
- 支援 `FC 0x03` 即時監控輪詢（`0000H~0005H` / `0000H~0002H`）與任意暫存器讀取
- 支援 `FC 0x06` 單一暫存器寫入與 `000DH` 恢復出廠設置保護確認
- 內建 RS-485 原始封包（TX/RX Hex）監看視窗

## 系統需求

- 桌面版 **Google Chrome** 或 **Microsoft Edge**（需支援 Web Serial API）
- USB 轉 RS-485 轉接器（需於作業系統安裝對應驅動）

## 本地開發啟動

```bash
npm install
npm run dev
```

啟動後請以 Chrome 或 Edge 開啟終端機顯示的 `http://localhost:5173`。
