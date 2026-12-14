import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Cloud,
  HardDrive,
  Loader2,
  LogOut,
  Mail,
  UploadCloud,
} from 'lucide-react';
import type {
  AnnotationIntensity,
  Book,
  ReaderFontFamily,
  ReaderSettings,
  ReadingActivity,
  ReadingTheme,
} from '../types/readly';
import {
  refreshCurrentUser,
  registerWithEmail,
  resendVerificationEmail,
  sendPasswordRecovery,
  signInWithEmail,
  signInWithGoogle,
  signOutUser,
} from '../services/firebase';
import { PWAInstallButton } from './PWAControls';
import { ReadingAnalyticsCard } from './ReadingAnalyticsCard';

interface ProfileViewProps {
  user: User | null;
  storageMode: 'cloud' | 'local';
  books: Book[];
  activity: ReadingActivity[];
  savedCount: number;
  settings: ReaderSettings;
  onUpdateSettings: (next: ReaderSettings) => void;
  onSyncLocalToCloud: () => Promise<number>;
  onUserRefreshed?: (refreshedUser: User | null) => Promise<void>;
}

type AuthMode = 'signin' | 'register' | 'reset';

export const ProfileView: React.FC<ProfileViewProps> = ({
  user,
  storageMode,
  books,
  activity,
  savedCount,
  settings,
  onUpdateSettings,
  onSyncLocalToCloud,
  onUserRefreshed,
}) => {
  const [authMode, setAuthMode] = useState<AuthMode>('signin');
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [syncingLocal, setSyncingLocal] = useState(false);

  const handleGoogleSignIn = async () => {
    setAuthLoading(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      if (authMode === 'signin') {
        await signInWithEmail(email.trim(), password);
      } else if (authMode === 'register') {
        await registerWithEmail(email.trim(), password, displayName);
        setAuthNotice(
          'Account created! Please check your inbox and verify your email address before cloud sync activates.'
        );
      } else {
        await sendPasswordRecovery(email.trim());
        setAuthNotice('Password reset instructions have been sent to your email.');
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Authentication request failed.';
      if (raw.includes('operation-not-allowed')) {
        setAuthError(
          'Email/Password sign-in is not yet enabled on this Firebase project. Use Continue with Google above, or enable Email/Password in Firebase Console > Authentication > Sign-in method.'
        );
      } else {
        setAuthError(raw);
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = async () => {
    setAuthLoading(true);
    try {
      await signOutUser();
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSyncLocal = async () => {
    setSyncingLocal(true);
    setAuthNotice(null);
    setAuthError(null);
    try {
      const count = await onSyncLocalToCloud();
      setAuthNotice(
        count > 0
          ? `Uploaded ${count} local ${count === 1 ? 'book' : 'books'} to your private cloud library.`
          : 'All books on this device are already synced to your cloud library.'
      );
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to sync local books.');
    } finally {
      setSyncingLocal(false);
    }
  };

  const handleResendVerification = async () => {
    setAuthLoading(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      await resendVerificationEmail();
      setAuthNotice('Verification email sent. Please check your inbox and spam folder.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not resend verification email.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleRefreshVerification = async () => {
    setAuthLoading(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      const refreshed = await refreshCurrentUser();
      if (onUserRefreshed) {
        await onUserRefreshed(refreshed);
      }
      if (refreshed?.emailVerified) {
        setAuthNotice('Email verified! Cloud synchronization is now active.');
      } else {
        setAuthNotice('Email is still unverified. Click the link in your inbox, then refresh again.');
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not refresh verification status.');
    } finally {
      setAuthLoading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-6 pb-24 md:py-10 space-y-8">
      <div>
        <h1 className="font-serif-editorial text-2xl sm:text-3xl font-semibold tracking-tight">
          Profile &amp; Preferences
        </h1>
        <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
          Account synchronization, reading statistics, and default typography
        </p>
      </div>

      {/* Account & Storage Mode Card */}
      <section
        aria-labelledby="account-heading"
        className="rounded-2xl border p-6 space-y-5"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              {storageMode === 'cloud' ? (
                <Cloud className="w-4 h-4" style={{ color: 'var(--success)' }} />
              ) : (
                <HardDrive className="w-4 h-4" style={{ color: 'var(--accent)' }} />
              )}
              <h2 id="account-heading" className="font-serif-editorial text-lg font-semibold">
                {storageMode === 'cloud' ? 'Cloud Synchronized Account' : 'Local Device Mode'}
              </h2>
            </div>
            <p className="text-xs leading-relaxed max-w-xl" style={{ color: 'var(--text-secondary)' }}>
              {storageMode === 'cloud'
                ? 'Your private library, reading progress, cached annotations, book memory, and saved notes sync securely to Cloud Firestore under your personal account.'
                : 'Books and notes are currently stored privately on this browser device only (IndexedDB). Sign in to sync your library across devices with Firebase.'}
            </p>
          </div>
        </div>

        {authError && (
          <div
            role="alert"
            className="rounded-xl border p-3.5 text-xs leading-relaxed"
            style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
          >
            {authError}
          </div>
        )}

        {authNotice && (
          <div
            role="status"
            className="rounded-xl border p-3.5 text-xs leading-relaxed"
            style={{ borderColor: 'var(--success)', color: 'var(--success)' }}
          >
            {authNotice}
          </div>
        )}

        {user ? (
          <div className="space-y-4">
            <div
              className="rounded-xl border p-4 flex flex-wrap items-center justify-between gap-4"
              style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-main)' }}
            >
              <div>
                <p className="text-sm font-semibold">{user.displayName || 'READLY Reader'}</p>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  {user.email} · {user.emailVerified ? 'Verified account' : 'Email verification pending'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {user.emailVerified ? (
                  <button
                    type="button"
                    disabled={syncingLocal}
                    onClick={handleSyncLocal}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-medium min-h-[40px] cursor-pointer disabled:opacity-50"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    {syncingLocal ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <UploadCloud className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                    )}
                    <span>Sync Local Books</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={authLoading}
                      onClick={handleResendVerification}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-medium min-h-[40px] cursor-pointer disabled:opacity-50"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      <Mail className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                      <span>Resend Verification</span>
                    </button>
                    <button
                      type="button"
                      disabled={authLoading}
                      onClick={handleRefreshVerification}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium text-white min-h-[40px] cursor-pointer disabled:opacity-50"
                      style={{ backgroundColor: 'var(--accent)' }}
                    >
                      <span>I&apos;ve Verified — Refresh</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  disabled={authLoading}
                  onClick={handleSignOut}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-medium min-h-[40px] cursor-pointer"
                  style={{ borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={authLoading}
                onClick={handleGoogleSignIn}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg text-sm font-medium text-white min-h-[44px] cursor-pointer disabled:opacity-50"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                {authLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                <span>Continue with Google</span>
              </button>
              <button
                type="button"
                onClick={() => setShowEmailForm((s) => !s)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border text-sm font-medium min-h-[44px] cursor-pointer"
                style={{ borderColor: 'var(--border)' }}
              >
                <Mail className="w-4 h-4" />
                <span>{showEmailForm ? 'Hide Email Sign-In' : 'Use Email & Password'}</span>
              </button>
            </div>

            {showEmailForm && (
              <form
                onSubmit={handleEmailSubmit}
                className="rounded-xl border p-4 space-y-3 max-w-md"
                style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-main)' }}
              >
                <div className="flex items-center gap-2 text-xs">
                  {(['signin', 'register', 'reset'] as AuthMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setAuthMode(m);
                        setAuthError(null);
                      }}
                      className="px-2.5 py-1.5 rounded-md font-medium cursor-pointer"
                      style={{
                        backgroundColor: authMode === m ? 'var(--text-primary)' : 'transparent',
                        color: authMode === m ? 'var(--bg-main)' : 'var(--text-secondary)',
                      }}
                    >
                      {m === 'signin' ? 'Sign In' : m === 'register' ? 'Register' : 'Recover Password'}
                    </button>
                  ))}
                </div>

                {authMode === 'register' && (
                  <div>
                    <label htmlFor="auth-name" className="block text-xs font-medium mb-1">
                      Display Name
                    </label>
                    <input
                      id="auth-name"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full min-h-[42px] px-3 rounded-lg border text-sm"
                      style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="auth-email" className="block text-xs font-medium mb-1">
                    Email Address
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-lg border text-sm"
                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
                  />
                </div>

                {authMode !== 'reset' && (
                  <div>
                    <label htmlFor="auth-password" className="block text-xs font-medium mb-1">
                      Password
                    </label>
                    <input
                      id="auth-password"
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full min-h-[42px] px-3 rounded-lg border text-sm"
                      style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={authLoading}
                  className="w-full min-h-[42px] rounded-lg text-sm font-medium text-white cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  {authMode === 'signin'
                    ? 'Sign In'
                    : authMode === 'register'
                      ? 'Create Account'
                      : 'Send Recovery Email'}
                </button>
              </form>
            )}
          </div>
        )}
      </section>

      {/* Daily, Weekly & Monthly Reading Statistics + Trends */}
      <ReadingAnalyticsCard books={books} activity={activity} savedCount={savedCount} />

      {/* Default Reader Appearance */}
      <section
        aria-labelledby="defaults-heading"
        className="rounded-2xl border p-6 space-y-5"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
      >
        <h2 id="defaults-heading" className="font-serif-editorial text-lg font-semibold">
          Default Reading Environment
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
          <div className="space-y-2">
            <span className="text-xs font-medium">Reading Theme</span>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'warm', label: 'Warm' },
                  { id: 'light', label: 'Light' },
                  { id: 'dark', label: 'Dark' },
                ] as Array<{ id: ReadingTheme; label: string }>
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onUpdateSettings({ ...settings, theme: t.id })}
                  className="py-2 rounded-lg border text-xs font-medium min-h-[40px] cursor-pointer"
                  style={{
                    borderColor: settings.theme === t.id ? 'var(--accent)' : 'var(--border)',
                    backgroundColor: settings.theme === t.id ? 'var(--bg-secondary)' : 'transparent',
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="profile-font" className="text-xs font-medium block">
              Book Typography
            </label>
            <select
              id="profile-font"
              value={settings.fontFamily}
              onChange={(e) =>
                onUpdateSettings({ ...settings, fontFamily: e.target.value as ReaderFontFamily })
              }
              className="w-full min-h-[40px] px-3 rounded-lg border text-xs"
              style={{ backgroundColor: 'var(--bg-main)', borderColor: 'var(--border)' }}
            >
              <option value="lora">Lora Serif</option>
              <option value="source-serif">Source Serif 4</option>
              <option value="georgia">Georgia</option>
              <option value="jakarta">Plus Jakarta Sans</option>
            </select>
          </div>

          <div className="space-y-2">
            <label htmlFor="profile-intensity" className="text-xs font-medium block">
              Annotation Intensity
            </label>
            <select
              id="profile-intensity"
              value={settings.annotationIntensity}
              onChange={(e) =>
                onUpdateSettings({
                  ...settings,
                  annotationIntensity: e.target.value as AnnotationIntensity,
                })
              }
              className="w-full min-h-[40px] px-3 rounded-lg border text-xs"
              style={{ backgroundColor: 'var(--bg-main)', borderColor: 'var(--border)' }}
            >
              <option value="light">Light</option>
              <option value="standard">Standard</option>
              <option value="comprehensive">Comprehensive (Default)</option>
            </select>
          </div>
        </div>
      </section>

      {/* Install PWA Section */}
      <section
        aria-labelledby="pwa-heading"
        className="rounded-2xl border p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
      >
        <div>
          <h2 id="pwa-heading" className="font-serif-editorial text-lg font-semibold">
            Install READLY as an App
          </h2>
          <p className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            Add READLY to your Android or desktop home screen for distraction-free full-screen reading and
            offline access to your books.
          </p>
        </div>
        <PWAInstallButton />
      </section>
    </div>
  );
};
