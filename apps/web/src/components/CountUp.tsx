import React, { useEffect, useRef, useState } from 'react';

function parseNumber(v: any): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const cleaned = v.replace(/[^0-9.-]/g, '');
    const n = Number(cleaned);
    if (Number.isFinite(n) && cleaned !== '') return n;
  }
  return null;
}

export default function CountUp({ value, duration = 900 }: { value: any; duration?: number }) {
  const target = parseNumber(value);
  const [display, setDisplay] = useState(0);
  const raf = useRef<number | null>(null);

  useEffect(() => {
    if (target === null) return;
    const start = performance.now();
    const from = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(from + (target - from) * eased));
      if (t < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => { if (raf.current) cancelAnimationFrame(raf.current); };
  }, [target, duration]);

  if (target === null) return <>{value}</>;
  // Preserve prefix/suffix from original value (e.g. currency symbols)
  const str = String(value);
  const prefix = str.match(/^[^0-9-]*/)?.[0] || '';
  const suffix = str.match(/[^0-9.]*$/)?.[0] || '';
  const formatted = display.toLocaleString('en-IN');
  return <>{prefix}{formatted}{suffix}</>;
}
