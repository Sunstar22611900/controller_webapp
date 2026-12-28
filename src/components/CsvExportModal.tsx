import { useEffect, useMemo, useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { useI18n } from '../i18n';
import {
  type ControllerMode,
  getLocalizedStatusMap,
} from '../modbus/registers';

export interface MonitorHistorySample {
  ts: number;
  timeLabel: string;
  currentAMa: number;
  signalAPercent: number;
  statusA: number;
  currentBMa?: number;
  signalBPercent?: number;
  statusB?: number;
}

export type ExportScope = 'A' | 'B' | 'both';
export type ExportWindowMinutes = 1 | 3 | 5;

interface CsvExportModalProps {
  open: boolean;
  mode: ControllerMode;
  defaultScope: ExportScope;
  samples: MonitorHistorySample[];
  onClose: () => void;
}

const WINDOW_OPTIONS = [
  { minutes: 1 as ExportWindowMinutes, labelKey: 'csv.range1m' as const },
  { minutes: 3 as ExportWindowMinutes, labelKey: 'csv.range3m' as const },
  { minutes: 5 as ExportWindowMinutes, labelKey: 'csv.range5m' as const },
] as const;

const SCOPE_OPTIONS = [
  { scope: 'A' as ExportScope, labelKey: 'csv.scopeA' as const },
  { scope: 'B' as ExportScope, labelKey: 'csv.scopeB' as const },
  { scope: 'both' as ExportScope, labelKey: 'csv.scopeBoth' as const },
] as const;

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export default function CsvExportModal({
  open,
  mode,
  defaultScope,
  samples,
  onClose,
}: CsvExportModalProps) {
  const { locale, t } = useI18n();
  const [minutes, setMinutes] = useState<ExportWindowMinutes>(5);
  const [scope, setScope] = useState<ExportScope>(defaultScope);

  const resolveStatusLabel = (
    statusMap: Record<number, { label: string; isError: boolean }>,
    code: number | undefined
  ): string => {
    if (code === undefined) return '';
    return statusMap[code]?.label ?? t('conn.statusUnknown', { code });
  };

  useEffect(() => {
    if (!open) return;
    setMinutes(5);
    setScope(mode === 'single' ? 'A' : defaultScope);
  }, [open, mode, defaultScope]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  const filteredSamples = useMemo(() => {
    if (samples.length === 0) return [];
    const latestTs = samples[samples.length - 1].ts;
    const cutoff = latestTs - minutes * 60_000;
    return samples.filter((s) => s.ts >= cutoff);
  }, [samples, minutes]);

  if (!open) return null;

  const effectiveScope: ExportScope = mode === 'single' ? 'A' : scope;
  const startLabel = filteredSamples[0]?.timeLabel ?? '--';
  const endLabel =
    filteredSamples[filteredSamples.length - 1]?.timeLabel ?? '--';

  const handleDownload = () => {
    if (filteredSamples.length === 0) return;
    const statusMap = getLocalizedStatusMap(locale);

    let headers: string[];
    if (mode === 'single') {
      headers = [
        t('csv.colTime'),
        t('csv.colCurrent'),
        t('csv.colSignal'),
        t('csv.colStatusCode'),
        t('csv.colStatusDesc'),
      ];
    } else if (effectiveScope === 'A') {
      headers = [
        t('csv.colTime'),
        t('csv.colACurrent'),
        t('csv.colASignal'),
        t('csv.colAStatusCode'),
        t('csv.colAStatusDesc'),
      ];
    } else if (effectiveScope === 'B') {
      headers = [
        t('csv.colTime'),
        t('csv.colBCurrent'),
        t('csv.colBSignal'),
        t('csv.colBStatusCode'),
        t('csv.colBStatusDesc'),
      ];
    } else {
      headers = [
        t('csv.colTime'),
        t('csv.colACurrent'),
        t('csv.colASignal'),
        t('csv.colAStatusCode'),
        t('csv.colAStatusDesc'),
        t('csv.colBCurrent'),
        t('csv.colBSignal'),
        t('csv.colBStatusCode'),
        t('csv.colBStatusDesc'),
      ];
    }

    const rows = filteredSamples.map((sample) => {
      if (mode === 'single' || effectiveScope === 'A') {
        return [
          sample.timeLabel,
          sample.currentAMa,
          sample.signalAPercent.toFixed(1),
          sample.statusA,
          resolveStatusLabel(statusMap, sample.statusA),
        ]
          .map(escapeCsvCell)
          .join(',');
      }

      if (effectiveScope === 'B') {
        return [
          sample.timeLabel,
          sample.currentBMa ?? '',
          sample.signalBPercent !== undefined
            ? sample.signalBPercent.toFixed(1)
            : '',
          sample.statusB ?? '',
          resolveStatusLabel(statusMap, sample.statusB),
        ]
          .map(escapeCsvCell)
          .join(',');
      }

      return [
        sample.timeLabel,
        sample.currentAMa,
        sample.signalAPercent.toFixed(1),
        sample.statusA,
        resolveStatusLabel(statusMap, sample.statusA),
        sample.currentBMa ?? '',
        sample.signalBPercent !== undefined
          ? sample.signalBPercent.toFixed(1)
          : '',
        sample.statusB ?? '',
        resolveStatusLabel(statusMap, sample.statusB),
      ]
        .map(escapeCsvCell)
        .join(',');
    });

    const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp =
      `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
      `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const filename = `sunstar-${mode}-${effectiveScope}-${minutes}m-${stamp}.csv`;

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onClose();
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="csv-export-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl bg-slate-900 border border-slate-700 shadow-2xl p-5 space-y-4"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-lg bg-sky-500/15 border border-sky-500/30 text-sky-400">
              <Share className="w-4 h-4" />
            </div>
            <div>
              <h3 id="csv-export-title" className="text-base font-semibold text-white">
                {t('csv.title')}
              </h3>
              <p className="text-xs text-slate-400">
                {t('csv.subtitle')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('csv.closeAria')}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Time range presets */}
        <div className="space-y-2">
          <div className="text-xs font-medium text-slate-300">{t('csv.rangeLabel')}</div>
          <div className="grid grid-cols-3 gap-2">
            {WINDOW_OPTIONS.map((opt) => (
              <button
                key={opt.minutes}
                type="button"
                onClick={() => setMinutes(opt.minutes)}
                className={`px-3 py-2 rounded-lg text-xs font-medium border transition cursor-pointer ${
                  minutes === opt.minutes
                    ? 'bg-sky-600 border-sky-500 text-white'
                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                {t(opt.labelKey)}
              </button>
            ))}
          </div>
        </div>

        {/* Channel scope in dual mode */}
        {mode === 'dual' && (
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-300">{t('csv.scopeLabel')}</div>
            <div className="grid grid-cols-3 gap-2">
              {SCOPE_OPTIONS.map((opt) => (
                <button
                  key={opt.scope}
                  type="button"
                  onClick={() => setScope(opt.scope)}
                  className={`px-3 py-2 rounded-lg text-xs font-medium border transition cursor-pointer ${
                    scope === opt.scope
                      ? 'bg-indigo-600 border-indigo-500 text-white'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  {t(opt.labelKey)}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Summary box */}
        <div className="rounded-lg bg-slate-950/80 border border-slate-800 p-3 text-xs space-y-1.5">
          <div className="flex items-center justify-between text-slate-400">
            <span>{t('csv.timeSpanLabel')}</span>
            <span className="font-mono text-slate-200">
              {startLabel} ~ {endLabel}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-400">
            <span>{t('csv.countLabel')}</span>
            <span className="font-mono font-semibold text-sky-400">
              {t('csv.countUnit', { count: filteredSamples.length })}
            </span>
          </div>
        </div>

        {/* Actions */}
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium transition cursor-pointer"
          >
            {t('csv.cancel')}
          </button>
          <button
            type="button"
            disabled={filteredSamples.length === 0}
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-xs font-medium transition cursor-pointer disabled:cursor-not-allowed"
          >
            <Download className="w-3.5 h-3.5" />
            {t('csv.download')}
          </button>
        </div>
      </div>
    </div>
  );
}
