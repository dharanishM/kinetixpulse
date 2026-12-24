import { AnimatePresence, motion } from 'framer-motion';
import { FileInput, Play, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { ServiceId } from '../../shared/types.ts';

interface CustomSignalModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (payload: string, service: ServiceId) => void;
  isAnalyzing: boolean;
}

const SERVICES: ServiceId[] = [
  'api-gateway',
  'auth-service',
  'checkout-service',
  'payment-worker',
  'postgres-primary',
];

const SAMPLE_JSON_SPIKE = JSON.stringify(
  {
    timestamp: '2026-12-22T01:10:42Z',
    service: 'postgres-primary',
    trace_id: 'tr-ext-9931a',
    metric: 'pg_active_connections',
    baseline: 38,
    observed: 199,
    wait_event: 'Lock:tuple / SeqScan orders',
  },
  null,
  2,
);

const SAMPLE_LOG_ERROR = `2026-12-22T01:11:04.219Z ERROR [payment-worker] trace_id=tr-ext-8421b upstream TLS handshake timeout host=psp.internal timeout=3000ms retry=5/5 circuit_breaker=OPEN`;

export function CustomSignalModal({
  open,
  onClose,
  onSubmit,
  isAnalyzing,
}: CustomSignalModalProps) {
  const [payload, setPayload] = useState('');
  const [service, setService] = useState<ServiceId>('checkout-service');
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = payload.trim();
    if (cleaned.length < 8) {
      setValidationError('Paste at least 8 characters of raw log text or JSON telemetry.');
      return;
    }
    setValidationError(null);
    onSubmit(cleaned, service);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="custom-signal-title"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className="sonar-panel w-full max-w-2xl rounded-lg p-5 shadow-[0_0_50px_rgba(0,255,102,0.12)]"
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#00FF66]/20 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded border border-[#D4FF00]/45 bg-[#D4FF00]/10 text-[#D4FF00]">
                  <FileInput className="h-4 w-4" />
                </div>
                <div>
                  <h2 id="custom-signal-title" className="text-sm font-bold text-[#E6F8EC]">
                    Custom Signal Input Analyzer
                  </h2>
                  <p className="font-mono text-[11px] text-[#7A9E86]">
                    Paste a raw JSON metric spike or error log snippet to run the read-only RCA pipeline
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="rounded p-1 text-[#7A9E86] transition-colors hover:bg-[#00FF66]/10 hover:text-[#E6F8EC] cursor-pointer"
                aria-label="Close custom signal modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <label htmlFor="custom-service" className="font-mono text-[11px] text-[#84A98F]">
                    Target Service
                  </label>
                  <select
                    id="custom-service"
                    value={service}
                    onChange={(e) => setService(e.target.value as ServiceId)}
                    className="rounded border border-[#00FF66]/25 bg-[#030804] px-2.5 py-1 font-mono text-[11px] text-[#E6F8EC] focus:border-[#00FF66] focus:outline-none"
                  >
                    {SERVICES.map((svc) => (
                      <option key={svc} value={svc} className="bg-[#08120B]">
                        {svc}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
                  <span className="text-[#5C8069]">Presets:</span>
                  <button
                    type="button"
                    onClick={() => {
                      setService('postgres-primary');
                      setPayload(SAMPLE_JSON_SPIKE);
                      setValidationError(null);
                    }}
                    className="rounded border border-[#00FF66]/30 bg-[#00FF66]/10 px-2 py-1 text-[#00FF66] hover:bg-[#00FF66]/20 cursor-pointer"
                  >
                    JSON DB Spike
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setService('payment-worker');
                      setPayload(SAMPLE_LOG_ERROR);
                      setValidationError(null);
                    }}
                    className="rounded border border-[#D4FF00]/35 bg-[#D4FF00]/10 px-2 py-1 text-[#D4FF00] hover:bg-[#D4FF00]/20 cursor-pointer"
                  >
                    TLS Timeout Log
                  </button>
                </div>
              </div>

              <div>
                <textarea
                  value={payload}
                  onChange={(e) => {
                    setPayload(e.target.value);
                    if (validationError) setValidationError(null);
                  }}
                  rows={7}
                  placeholder='{"timestamp":"...","service":"checkout-service","error":"connection pool exhausted"}'
                  className="w-full rounded-md border border-[#00FF66]/25 bg-[#020603] p-3 font-mono text-[11.5px] leading-relaxed text-[#E6F8EC] placeholder:text-[#4D7059] focus:border-[#00FF66] focus:outline-none"
                />
                {validationError && (
                  <p className="mt-1 font-mono text-[11px] text-[#FF3355]">{validationError}</p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#00FF66]/15 pt-3">
                <span className="font-mono text-[10px] text-[#7A9E86]">
                  Sandboxed · 0 target mutations · Max 32 KB
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-md border border-[#00FF66]/20 bg-[#040c06] px-3.5 py-1.5 text-xs font-medium text-[#8EB098] hover:text-[#E6F8EC] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isAnalyzing}
                    className="flex items-center gap-1.5 rounded-md border border-[#00FF66]/60 bg-[#00FF66]/18 px-4 py-1.5 text-xs font-semibold text-[#00FF66] transition-colors hover:bg-[#00FF66]/28 disabled:opacity-50 cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {isAnalyzing ? 'Analyzing...' : 'Analyze Signal'}
                  </button>
                </div>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
