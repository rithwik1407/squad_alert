import { cn } from '@/lib/utils';

export type NeonTone = 'mint' | 'amber' | 'danger' | 'ember';

const TONE: Record<NeonTone, string> = {
  mint: 'text-emerald-300 ring-emerald-400/60 bg-emerald-500/15 shadow-[0_0_18px_-4px_rgb(74_222_128/.7)]',
  amber: 'text-amber-300 ring-amber-400/60 bg-amber-400/15 shadow-[0_0_18px_-4px_rgb(251_191_36/.7)]',
  danger: 'text-red-300 ring-red-400/60 bg-red-500/15 shadow-[0_0_18px_-4px_rgb(248_113_113/.7)]',
  ember: 'text-ember-300 ring-ember-400/60 bg-ember-500/15 shadow-glow',
};

/**
 * Uiverse-style neon segmented choice: a row of buttons where the picked one lights up in its own colour.
 * Real radio buttons underneath, so it works with the keyboard and screen readers.
 */
export function NeonChoice<T extends string>({ name, label, value, options, onChange, disabled }: {
  name: string;
  label: string;
  value: T | null;
  options: { value: T; label: string; tone: NeonTone }[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="min-w-0" disabled={disabled}>
      <legend className="sr-only">{label}</legend>
      <div className="grid grid-flow-col auto-cols-fr gap-2">
        {options.map((o) => {
          const on = value === o.value;
          return (
            <label key={o.value} className={cn(
              'relative flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl px-3 font-display text-sm font-bold uppercase tracking-wider ring-1 transition-[color,background-color,box-shadow] duration-200 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ember-400',
              on ? TONE[o.tone] : 'bg-white/[0.03] text-zinc-400 ring-white/10 hover:text-zinc-100',
              disabled && 'cursor-not-allowed opacity-60',
            )}>
              <input type="radio" name={name} value={o.value} checked={on} onChange={() => onChange(o.value)} className="sr-only" />
              {o.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
