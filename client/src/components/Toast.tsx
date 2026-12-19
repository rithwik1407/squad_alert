import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { Toaster } from './ui/sonner';

/** App-wide toasts, now on Sonner (stacking, swipe to dismiss, pause on hover). The useToast() API is unchanged. */
export function ToastProvider({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <Toaster />
    </>
  );
}

export function useToast() {
  return {
    success: (t: string) => toast.success(t),
    error: (t: string | unknown) => toast.error(typeof t === 'string' ? t : (t as Error)?.message ?? 'Something went wrong'),
    info: (t: string) => toast(t),
  };
}
