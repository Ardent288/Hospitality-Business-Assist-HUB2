import { useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HbaAiShell } from './components/HbaAiShell';
import { RecordingContextProvider } from './context/RecordingContextProvider';
import { SecurityContextProvider } from './context/SecurityContextProvider';
import { ThemeContextProvider } from './context/ThemeContextProvider';

export default function App() {
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  useEffect(() => {
    const onQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  return (
    <ThemeContextProvider>
      <ErrorBoundary>
        {mapsQuotaExceeded && (
          <div className="bg-amber-50 dark:bg-amber-950/80 border-b border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50">
            <span>
              Google Maps Platform quota reached. If you are the app owner, visit{' '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 dark:text-amber-100 hover:opacity-80"
              >
                maps developer site
              </a>{' '}
              for instructions to update your account.
            </span>
          </div>
        )}
        <SecurityContextProvider>
          <RecordingContextProvider>
            <HbaAiShell />
          </RecordingContextProvider>
        </SecurityContextProvider>
      </ErrorBoundary>
    </ThemeContextProvider>
  );
}

