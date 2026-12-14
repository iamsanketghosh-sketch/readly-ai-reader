import React from 'react';
import { BookOpen, Bookmark, Home, Library, Plus, User } from 'lucide-react';
import type { AppTab } from '../types/readly';

interface NavigationProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onOpenImport: () => void;
  hideMobileBar?: boolean;
}

const NAV_ITEMS: Array<{ id: AppTab; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'library', label: 'Library', icon: Library },
  { id: 'read', label: 'Read', icon: BookOpen },
  { id: 'saved', label: 'Saved', icon: Bookmark },
  { id: 'profile', label: 'Profile', icon: User },
];

export const DesktopTopBar: React.FC<NavigationProps> = ({
  activeTab,
  onSelectTab,
  onOpenImport,
}) => {
  return (
    <header
      className="hidden md:block sticky top-0 z-30 border-b"
      style={{
        backgroundColor: 'var(--bg-main)',
        borderColor: 'var(--border)',
      }}
    >
      <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single-line brand wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('home')}
          className="font-serif-editorial text-xl font-semibold tracking-tight whitespace-nowrap shrink-0 cursor-pointer"
          style={{ color: 'var(--text-primary)' }}
        >
          READLY
        </button>

        {/* Zone 2: Clean single-line text navigation links */}
        <nav aria-label="Primary navigation" className="flex items-center gap-7">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className="relative py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                style={{
                  color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                }}
              >
                {item.label}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 right-0 bottom-0 h-[2px]"
                    style={{ backgroundColor: 'var(--accent)' }}
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={onOpenImport}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium text-white transition-opacity hover:opacity-90 whitespace-nowrap shrink-0 cursor-pointer min-h-[40px]"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Import Book</span>
          </button>
        </div>
      </div>
    </header>
  );
};

export const MobileBottomNav: React.FC<NavigationProps> = ({
  activeTab,
  onSelectTab,
  hideMobileBar = false,
}) => {
  if (hideMobileBar) return null;

  return (
    <nav
      aria-label="Mobile navigation"
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t pb-safe"
      style={{
        backgroundColor: 'var(--bg-main)',
        borderColor: 'var(--border)',
      }}
    >
      <div className="grid grid-cols-5 h-16 items-center max-w-lg mx-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={active ? 'page' : undefined}
              className="flex flex-col items-center justify-center min-h-[48px] gap-1 transition-colors cursor-pointer"
              style={{
                color: active ? 'var(--accent-strong)' : 'var(--text-secondary)',
              }}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[11px] font-medium leading-none whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
