import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, ExternalLink, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWA';

export const PWAInstallButton: React.FC<{ variant?: 'compact' | 'full' }> = ({ variant = 'full' }) => {
  const { isInstallable, isInstalled, isIOS, isEmbedded, standaloneUrl, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!showGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowGuide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showGuide]);

  if (isInstalled) {
    if (variant === 'compact') return null;
    return (
      <p className="text-sm" style={{ color: 'var(--success)' }}>
        Installed on this device as a standalone app.
      </p>
    );
  }

  const handleClick = async () => {
    if (isInstallable && !isEmbedded) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  const handleCopyUrl = async () => {
    if (!standaloneUrl) return;
    try {
      await navigator.clipboard.writeText(standaloneUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`inline-flex items-center justify-center gap-2 rounded-lg border font-medium transition-colors whitespace-nowrap shrink-0 min-h-[44px] ${
          variant === 'compact' ? 'px-3 py-2 text-xs' : 'px-4 py-2.5 text-sm'
        }`}
        style={{
          borderColor: 'var(--border)',
          backgroundColor: 'var(--bg-elevated)',
          color: 'var(--text-primary)',
        }}
      >
        <Download className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
        <span>{isInstallable && !isEmbedded ? 'Install READLY App' : 'Install as App (PWA)'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowGuide(false);
          }}
        >
          <div
            className="w-full max-w-sm rounded-2xl border p-6 shadow-lg"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-start justify-between gap-4">
              <h3 id="pwa-guide-title" className="font-serif-editorial text-lg font-semibold">
                Install READLY on your device
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="min-h-[40px] min-w-[40px] -mt-2 -mr-2 flex items-center justify-center rounded-lg hover:opacity-75"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isEmbedded ? (
              <div className="mt-3 space-y-3 text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                <p>
                  READLY is currently open inside an embedded preview frame. If you tap{' '}
                  <strong>Add to Home Screen</strong> here, your browser installs the surrounding page instead of READLY.
                </p>
                <ol className="space-y-1.5">
                  <li>1. Open READLY directly in its own browser tab using the button below.</li>
                  <li>
                    2. In that new tab, tap{' '}
                    <strong>{isIOS ? 'Share → Add to Home Screen' : 'Menu (⋮) → Install app / Add to Home screen'}</strong>.
                  </li>
                  <li>3. Confirm to install <strong>READLY</strong> with its own icon.</li>
                </ol>
                {standaloneUrl && (
                  <div className="pt-1 space-y-2">
                    <a
                      href={standaloneUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full min-h-[44px] rounded-lg text-sm font-medium text-white inline-flex items-center justify-center gap-2"
                      style={{ backgroundColor: 'var(--accent)' }}
                    >
                      <ExternalLink className="w-4 h-4" />
                      <span>Open READLY in Full Tab</span>
                    </a>
                    <button
                      type="button"
                      onClick={handleCopyUrl}
                      className="w-full min-h-[44px] rounded-lg border text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
                      style={{ borderColor: 'var(--border)', color: 'var(--text-primary)' }}
                    >
                      {copied ? <Check className="w-4 h-4" style={{ color: 'var(--success)' }} /> : <Copy className="w-4 h-4" />}
                      <span>{copied ? 'Direct App Link Copied' : 'Copy Direct App Link'}</span>
                    </button>
                  </div>
                )}
              </div>
            ) : isIOS ? (
              <ol className="mt-3 space-y-2 text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                <li>1. Tap the <strong>Share</strong> icon in Safari&apos;s toolbar.</li>
                <li>2. Scroll down and select <strong>Add to Home Screen</strong>.</li>
                <li>3. Tap <strong>Add</strong> to open READLY full-screen.</li>
              </ol>
            ) : (
              <ol className="mt-3 space-y-2 text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                <li>1. Open your browser menu (three dots in Chrome on Android or desktop).</li>
                <li>2. Choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li>
                <li>3. Your imported books remain cached locally for offline reading.</li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className={`mt-4 w-full min-h-[44px] rounded-lg text-sm font-medium ${
                isEmbedded ? 'border' : 'text-white'
              }`}
              style={
                isEmbedded
                  ? { borderColor: 'var(--border)', color: 'var(--text-secondary)' }
                  : { backgroundColor: 'var(--accent)' }
              }
            >
              {isEmbedded ? 'Close' : 'Got it'}
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed top-3 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium shadow-sm"
      style={{
        backgroundColor: 'var(--bg-elevated)',
        borderColor: 'var(--border)',
        color: 'var(--text-primary)',
      }}
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
      <span>Offline — reading locally cached books</span>
    </div>
  );
};
