import { useEffect, useRef, useState } from 'react';
import { askConnector, OFFICIAL_LOGIN, storeLinks, type ConnectorStage } from '../lib/myAmrita';

interface Props {
  connected: boolean;
  connect: (onStage: (stage: ConnectorStage) => void) => Promise<void>;
  disconnect: () => Promise<void>;
}

export function MyAmritaConnection({ connected, connect, disconnect }: Props) {
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<ConnectorStage>('checking');
  const [error, setError] = useState('');
  const returningFromStore = useRef(false);
  const check = () => askConnector('status').then(() => setInstalled(true), () => setInstalled(false));
  useEffect(() => {
    void check();
    const detectAfterInstall = () => {
      if (returningFromStore.current && document.visibilityState === 'visible') {
        returningFromStore.current = false;
        // Manifest content scripts are injected on a new document load.
        location.reload();
      }
    };
    document.addEventListener('visibilitychange', detectAfterInstall);
    return () => document.removeEventListener('visibilitychange', detectAfterInstall);
  }, []);
  const run = async (operation: () => Promise<void>) => {
    setBusy(true);
    setStage('checking');
    setError('');
    try { await operation(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not connect to MyAmrita.'); }
    finally { setBusy(false); }
  };
  const edge = /Edg\//.test(navigator.userAgent);
  const store = edge ? storeLinks.edge ?? storeLinks.chrome : storeLinks.chrome;
  const mobile = /Android|iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  return <section className="space-y-3" aria-label="MyAmrita connection">
    <h2 className="font-display font-bold text-ink">MyAmrita</h2>
    {connected ? <>
      <p className="text-sm text-ink-soft">Attendance uses your official university browser session.</p>
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => void run(disconnect)}>Disconnect MyAmrita</button>
    </> : <>
      {installed === false && <div className="space-y-2 text-sm text-ink-soft">
        <p>{mobile ? 'Live MyAmrita is unavailable here without a compatible connector. Open the official portal for live data, or open a saved attendance snapshot below.' : store ? 'Install the MyAmrita Connector for your browser, then reload this page.' : 'The MyAmrita Connector was not detected. The public store listing is not configured for this deployment.'}</p>
        {mobile ? <a className="btn-secondary min-h-[44px]" href={OFFICIAL_LOGIN} target="_blank" rel="noopener noreferrer">Open official MyAmrita</a> : store && <a className="inline-block font-semibold text-brand-500 underline" href={store} target="_blank" rel="noopener noreferrer" onClick={() => { returningFromStore.current = true; }}>Get the MyAmrita Connector</a>}
      </div>}
      {!(mobile && installed === false) && <button type="button" className="btn-secondary w-full" disabled={busy || installed !== true} onClick={() => void run(() => connect(setStage))}>
        Connect MyAmrita
      </button>}
      {(busy || installed === null) && <p className="text-sm text-ink-faint" role="status">{stage === 'consent' ? 'Allow attendance sharing in the connector tab.' : stage === 'sign-in' ? 'Complete sign-in in the official MyAmrita tab.' : 'Checking MyAmrita…'}</p>}
    </>}
    {error && <p className="text-sm text-rose-600 dark:text-rose-400" role="alert">{error}</p>}
  </section>;
}