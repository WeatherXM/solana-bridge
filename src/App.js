import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { ROUTES, SOLANA_ROUTE, resolveInitialRoute } from './routes';
import WttBridge from './components/WttBridge';
import { ArbitrumNativeCard, EthereumBaseCard } from './components/HandoffCards';

// Wormhole Connect is large; only download it when the Solana tab is opened.
const SolanaBridge = lazy(() => import('./components/SolanaBridge'));

const REPO_URL = 'https://github.com/WeatherXM/solana-bridge';

function initialRoute() {
  if (typeof window === 'undefined' || !window.location) return resolveInitialRoute();
  return resolveInitialRoute({ hostname: window.location.hostname, hash: window.location.hash });
}

function App() {
  const [route, setRoute] = useState(initialRoute);
  // Once opened, the Solana bridge stays mounted (hidden) so an in-flight NTT
  // transfer is not lost when the user looks at another tab.
  const [solanaOpened, setSolanaOpened] = useState(route === SOLANA_ROUTE);

  const go = useCallback((id) => {
    setRoute(id);
    if (id === SOLANA_ROUTE) setSolanaOpened(true);
    if (typeof window !== 'undefined' && window.history && window.history.replaceState) {
      window.history.replaceState(null, '', '#' + id);
    }
  }, []);

  useEffect(() => {
    const onHash = () => {
      const next = resolveInitialRoute({ hostname: window.location.hostname, hash: window.location.hash });
      setRoute(next);
      if (next === SOLANA_ROUTE) setSolanaOpened(true);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  return (
    <div className="wxb-app">
      <header className="wxb-header">
        <div className="wxb-brand">
          <img src="/logo192.png" alt="" width="36" height="36" />
          <div>
            <h1>WXM Bridge</h1>
            <p>Move WXM between Ethereum, Arbitrum, Base and Solana</p>
          </div>
        </div>
        <nav className="wxb-tabs" role="tablist" aria-label="Bridge route">
          {ROUTES.map((r) => (
            <button
              key={r.id}
              type="button"
              role="tab"
              id={'tab-' + r.id}
              aria-selected={route === r.id}
              aria-controls={'panel-' + r.id}
              className={'wxb-tab' + (route === r.id ? ' is-active' : '')}
              onClick={() => go(r.id)}
            >
              <span className="wxb-tab-label">{r.label}</span>
              <span className="wxb-tab-tech">{r.tech}</span>
            </button>
          ))}
        </nav>
      </header>

      <main className="wxb-main">
        {/* Always mounted so pending Arbitrum <-> Base transfers keep polling. */}
        <section
          id="panel-arbitrum-base"
          role="tabpanel"
          aria-labelledby="tab-arbitrum-base"
          hidden={route !== 'arbitrum-base'}
        >
          <WttBridge onNavigate={go} />
        </section>

        {solanaOpened && (
          <section
            id="panel-ethereum-solana"
            role="tabpanel"
            aria-labelledby="tab-ethereum-solana"
            hidden={route !== SOLANA_ROUTE}
          >
            <Suspense fallback={<p className="wxb-loading">Loading the Ethereum ↔ Solana bridge…</p>}>
              <SolanaBridge />
            </Suspense>
          </section>
        )}

        {route === 'ethereum-arbitrum' && (
          <section id="panel-ethereum-arbitrum" role="tabpanel" aria-labelledby="tab-ethereum-arbitrum">
            <ArbitrumNativeCard onNavigate={go} />
          </section>
        )}

        {route === 'ethereum-base' && (
          <section id="panel-ethereum-base" role="tabpanel" aria-labelledby="tab-ethereum-base">
            <EthereumBaseCard onNavigate={go} />
          </section>
        )}
      </main>

      {route !== SOLANA_ROUTE && (
        <footer className="wxb-footer">
          <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
            Open source on GitHub: WeatherXM/solana-bridge
          </a>
          <span>Arbitrum ↔ Base is powered by the Wormhole Token Bridge</span>
        </footer>
      )}
    </div>
  );
}

export default App;
