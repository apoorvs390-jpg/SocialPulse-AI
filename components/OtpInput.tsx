'use client';
import { useRef } from 'react';

// Six boxes. Typing auto-advances; Backspace/arrow keys work; pasting a whole code (or mobile/SMS autofill) fills every box.
export default function OtpInput({ value, onChange, disabled, autoFocus }: { value: string; onChange: (v: string) => void; disabled?: boolean; autoFocus?: boolean }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const clean = (s: string) => s.replace(/[^0-9]/g, '').slice(0, 6);
  const put = (next: string, focus: number) => { onChange(next); refs.current[Math.min(focus, 5)]?.focus(); };
  return (
    <div role='group' aria-label='6-digit verification code' style={{ display: 'flex', gap: 8, justifyContent: 'center' }}
      onPaste={(e) => { e.preventDefault(); const t = clean(e.clipboardData.getData('text')); if (t) put(t, t.length); }}>
      {Array.from({ length: 6 }, (_, i) => (
        <input key={i} ref={(el) => { refs.current[i] = el; }} value={value[i] || ''} inputMode='numeric' pattern='[0-9]*' maxLength={6}
          autoComplete={i === 0 ? 'one-time-code' : 'off'} disabled={disabled} autoFocus={autoFocus && i === 0} aria-label={`Digit ${i + 1} of 6`}
          style={{ flex: '1 1 0', minWidth: 0, maxWidth: 52, height: 54, textAlign: 'center', fontSize: 22, fontWeight: 600, padding: 0 }}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const t = clean(e.target.value), pos = Math.min(i, value.length);
            if (!t) return put(value.slice(0, pos) + value.slice(pos + 1), pos);
            if (t.length > 1) return put(clean(value.slice(0, pos) + t), pos + t.length);
            put(clean(value.slice(0, pos) + t + value.slice(pos + 1)), pos + 1);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !value[i] && i > 0) { e.preventDefault(); put(value.slice(0, i - 1) + value.slice(i), i - 1); }
            if (e.key === 'ArrowLeft' && i > 0) refs.current[i - 1]?.focus();
            if (e.key === 'ArrowRight' && i < 5) refs.current[i + 1]?.focus();
          }} />
      ))}
    </div>
  );
}
