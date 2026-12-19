import { Toaster as Sonner } from 'sonner';

/** App-wide toasts (Sonner) in the RARE look: top on phones, bottom-right on wider screens, swipe to dismiss. */
export function Toaster() {
  const phone = typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches;
  return (
    <Sonner
      theme="dark"
      position={phone ? 'top-center' : 'bottom-right'}
      offset={phone ? 'max(0.75rem, calc(env(safe-area-inset-top) + 0.5rem))' : 24}
      visibleToasts={3}
      duration={3800}
      closeButton
      richColors
      toastOptions={{
        classNames: {
          toast: 'glass !rounded-lg !border-white/10 !bg-ink-850/95 !text-zinc-100 !shadow-2xl font-sans',
          description: '!text-zinc-400',
          actionButton: '!bg-ember-500 !text-ink-950 !font-display !font-bold !uppercase',
          closeButton: '!bg-ink-800 !border-white/10 !text-zinc-400',
        },
      }}
    />
  );
}
