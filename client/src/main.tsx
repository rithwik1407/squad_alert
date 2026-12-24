import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'framer-motion';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './components/Toast';
import { DialogProvider } from './components/Modal';
import { TooltipProvider } from './components/ui/tooltip';
import { installSparks } from './lib/spark';
import { startIntro3D } from './lib/intro3d';
import { installSounds } from './lib/sound';

installSparks();
installSounds();
startIntro3D();
import { App } from './App';
import { EmberCursor } from './components/EmberCursor';
import { ApiError, isTransient, retryDelay } from './lib/api';
import { ErrorBoundary } from './components/ErrorBoundary';
import 'lenis/dist/lenis.css';
import './index.css';
import { startSmoothScroll } from './lib/smoothScroll';
import { listenForAlerts } from './lib/alertSound';
import { reloadForNewVersion } from './lib/staleReload';

// Vite reports a page file of an older deploy that no longer exists: reload once to get the new version.
window.addEventListener('vite:preloadError', (e) => {
  if (reloadForNewVersion()) e.preventDefault();
});

const qc = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: true,
      staleTime: 30_000,
      // Only retry when trying again can help (busy / waking server, dropped connection), with backoff.
      // Retrying 4xx answers like 401 or 404 just adds load, and piling retries on a 429 makes it worse.
      retry: (count, e) => (e instanceof ApiError ? isTransient(e) && count < 3 : count < 2),
      retryDelay,
    },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <MotionConfig reducedMotion="user">
        <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <ToastProvider>
            <TooltipProvider delayDuration={250}>
            <DialogProvider>
              <AuthProvider>
                <ErrorBoundary fullScreen>
                  <App />
                  <EmberCursor />
                </ErrorBoundary>
              </AuthProvider>
            </DialogProvider>
            </TooltipProvider>
          </ToastProvider>
        </BrowserRouter>
      </MotionConfig>
    </QueryClientProvider>
  </StrictMode>,
);

listenForAlerts();
startSmoothScroll();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
