import React, { useEffect, useState } from 'react';

interface BookCoverProps {
  title: string;
  author: string;
  coverDataUrl?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const COVER_TONES = [
  { bg: '#E6DEC8', spine: '#D4C8AE', ink: '#2B261F', rule: '#A67C52' },
  { bg: '#DDD8CD', spine: '#C9C2B4', ink: '#262522', rule: '#7A6855' },
  { bg: '#E4D8CC', spine: '#D2C1B0', ink: '#2D241D', rule: '#8F6441' },
  { bg: '#D8DDD7', spine: '#C2C9C0', ink: '#222823', rule: '#546B5A' },
  { bg: '#E1D9D5', spine: '#CFC3BD', ink: '#2B2321', rule: '#8A5F52' },
];

function pickTone(title: string) {
  let hash = 0;
  for (let i = 0; i < title.length; i++) {
    hash = (hash * 31 + title.charCodeAt(i)) >>> 0;
  }
  return COVER_TONES[hash % COVER_TONES.length];
}

export const BookCover: React.FC<BookCoverProps> = ({
  title,
  author,
  coverDataUrl,
  size = 'md',
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [coverDataUrl]);

  const tone = pickTone(title || 'Book');

  const sizeClasses =
    size === 'sm'
      ? 'w-14 h-20 rounded-md'
      : size === 'lg'
        ? 'w-36 h-52 sm:w-40 sm:h-56 rounded-lg'
        : 'w-full aspect-[3/4] rounded-lg';

  if (coverDataUrl && !imgError) {
    return (
      <div
        className={`relative overflow-hidden shrink-0 border ${sizeClasses} ${className}`}
        style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-secondary)' }}
      >
        <img
          src={coverDataUrl}
          alt={`Cover of ${title}`}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 w-2 bg-gradient-to-r from-black/15 to-transparent"
        />
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden shrink-0 border flex flex-col justify-between select-none ${sizeClasses} ${className}`}
      style={{
        backgroundColor: tone.bg,
        borderColor: 'var(--border)',
        color: tone.ink,
      }}
      aria-label={`Cover of ${title}`}
    >
      <div
        aria-hidden="true"
        className="absolute inset-y-0 left-0 w-2.5"
        style={{ backgroundColor: tone.spine }}
      />
      <div className={size === 'sm' ? 'pl-3 pr-1.5 pt-2 pb-1.5 flex flex-col justify-between h-full' : 'pl-5 pr-3.5 py-4 flex flex-col justify-between h-full'}>
        <div>
          <div
            className={size === 'sm' ? 'h-px w-4 mb-1.5' : 'h-px w-8 mb-3'}
            style={{ backgroundColor: tone.rule }}
          />
          <p
            className={`font-serif-editorial font-semibold leading-snug line-clamp-4 ${
              size === 'sm' ? 'text-[9px]' : size === 'lg' ? 'text-base' : 'text-sm'
            }`}
          >
            {title || 'Untitled Book'}
          </p>
        </div>
        {size !== 'sm' && (
          <p className="text-[11px] opacity-75 truncate font-medium">
            {author || 'Unknown Author'}
          </p>
        )}
      </div>
    </div>
  );
};
