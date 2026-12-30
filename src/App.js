import React, { Component, Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { ROUTES, SOLANA_ROUTE, resolveInitialRoute } from './routes';
import WttBridge from './components/WttBridge';
import { ArbitrumNativeCard, EthereumBaseCard } from './components/HandoffCards';
import { ChainIcon, WeatherXMLogo } from './components/ui';

// Wormhole Connect is large; only download it when the Solana tab is opened.
const SolanaBridge = lazy(() => import('./components/SolanaBridge'));

const REPO_URL = 'https://github.com/WeatherXM/wxm-bridge';
const COMMIT_SHA = (process.env.REACT_APP_COMMIT_SHA || '').trim();
const SHORT_SHA = /^[0-9a-f]{7,40}$/i.test(COMMIT_SHA) ? COMMIT_SHA.slice(0, 7) : '';
const RUN_ID = /^\d+$/.test((process.env.REACT_APP_RUN_ID || '').trim()) ? process.env.REACT_APP_RUN_ID.trim() : '';
const VERIFY_URL = RUN_ID
  ? REPO_URL + '/actions/runs/' + RUN_ID
  : REPO_URL + '/attestations';

class SolanaErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="wxb-card">
          <div className="wxb-card-head">
            <h2>Ethereum ↔ Solana</h2>
            <p>This bridge did not load. We may have just released an update. Reload the page to try again.</p>
          </div>
          <button
            type="button"
            className="wxb-button wxb-button-primary"
            onClick={() => window.location.reload()}
          >
            Reload page
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function initialRoute() {
  if (typeof window === 'undefined' || !window.location) return resolveInitialRoute();
  return resolveInitialRoute({ hostname: window.location.hostname, hash: window.location.hash });
}

function App() {
  const [route, setRoute] = useState(initialRoute);
  // Once opened, the Solana bridge stays mounted (hidden) so an in-flight NTT
  // transfer is not lost when the user looks at another tab.
  const [solanaOpened, setSolanaOpened] = useState(route === SOLANA_ROUTE);
  const [directionRequest, setDirectionRequest] = useState(null);

  const go = useCallback((id, opts) => {
    setRoute(id);
    if (id === SOLANA_ROUTE) setSolanaOpened(true);
    if (opts && opts.sourceKey) {
      setDirectionRequest({ sourceKey: opts.sourceKey, nonce: Date.now() });
    }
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
          <WeatherXMLogo />
          <div>
            <h1>WXM Bridge</h1>
            <p>Move your WXM between chains. Always 1:1.</p>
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
              <span className="wxb-tab-icons">
                {r.chains.map((chain) => (
                  <ChainIcon key={chain} chain={chain} size={22} />
                ))}
              </span>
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
          <WttBridge onNavigate={go} directionRequest={directionRequest} />
        </section>

        {solanaOpened && (
          <section
            id="panel-ethereum-solana"
            role="tabpanel"
            aria-labelledby="tab-ethereum-solana"
            hidden={route !== SOLANA_ROUTE}
          >
            <SolanaErrorBoundary>
              <Suspense fallback={<p className="wxb-loading">Loading the Ethereum ↔ Solana bridge…</p>}>
                <SolanaBridge />
              </Suspense>
            </SolanaErrorBoundary>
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

      <footer className="wxb-footer">
        <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
          Open source on GitHub
        </a>
        {SHORT_SHA && (
          <a href={REPO_URL + '/commit/' + COMMIT_SHA} target="_blank" rel="noopener noreferrer">
            Build {SHORT_SHA}
          </a>
        )}
        <a href={VERIFY_URL} target="_blank" rel="noopener noreferrer">
          Verify build
        </a>
        <span>
          {route === SOLANA_ROUTE
            ? 'Ethereum ↔ Solana runs on Wormhole NTT'
            : 'Arbitrum ↔ Base runs on the Wormhole Token Bridge'}
        </span>
      </footer>
    </div>
  );
}

export default App;
