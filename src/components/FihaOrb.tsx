import { useState } from 'react';

export const FIHA_AVATAR_SRC = '/src/assets/images/fiha_avatar_emblem_1795747372277.jpg';

interface FihaAvatarProps {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function FihaAvatar({ size = 'md', className = '' }: FihaAvatarProps) {
  const [imgError, setImgError] = useState(false);
  const dims =
    size === 'sm' ? 'w-7 h-7' : size === 'lg' ? 'w-11 h-11' : 'w-8 h-8';

  if (imgError) {
    return (
      <div
        className={`${dims} rounded-full bg-gradient-to-br from-indigo-500 via-violet-500 to-sky-500 flex items-center justify-center text-white font-semibold text-xs shrink-0 ${className}`}
        aria-label="Fiha emblem"
      >
        F
      </div>
    );
  }

  return (
    <img
      src={FIHA_AVATAR_SRC}
      alt="Fiha AI assistant emblem"
      referrerPolicy="no-referrer"
      onError={() => setImgError(true)}
      className={`${dims} rounded-full object-cover ring-1 ring-indigo-400/30 shrink-0 ${className}`}
    />
  );
}

interface FihaOrbProps {
  mode?: 'idle' | 'listening' | 'speaking' | 'thinking';
  level?: number;
  size?: 'md' | 'lg';
  animated?: boolean;
}

export function FihaOrb({
  mode = 'idle',
  level = 0,
  size = 'md',
  animated = true,
}: FihaOrbProps) {
  const [imgError, setImgError] = useState(false);
  const clamped = Math.max(0, Math.min(1, level));
  const dynamicScale = mode === 'speaking' || mode === 'listening' ? 1 + clamped * 0.16 : 1;

  const containerSize = size === 'lg' ? 'w-44 h-44' : 'w-28 h-28';
  const coreSize = size === 'lg' ? 'w-28 h-28' : 'w-18 h-18';

  const ringColor =
    mode === 'listening'
      ? 'border-sky-400/50'
      : mode === 'speaking'
        ? 'border-violet-400/60'
        : mode === 'thinking'
          ? 'border-indigo-400/50'
          : 'border-indigo-500/25';

  const glowBg =
    mode === 'listening'
      ? 'from-sky-500/25 via-indigo-500/20 to-transparent'
      : mode === 'speaking'
        ? 'from-violet-500/30 via-indigo-500/25 to-transparent'
        : 'from-indigo-500/20 via-violet-500/15 to-transparent';

  return (
    <div className={`relative flex items-center justify-center ${containerSize} select-none`}>
      {/* Ambient radial light field */}
      <div
        className={`absolute inset-0 rounded-full bg-radial ${glowBg} blur-2xl transition-transform duration-150 ${
          animated && mode === 'idle' ? 'animate-fiha-breathe' : ''
        }`}
        style={{ transform: `scale(${dynamicScale * 1.15})` }}
      />

      {/* Outer orbital ring */}
      <div
        className={`absolute inset-2 rounded-full border ${ringColor} ${
          animated ? 'animate-fiha-orbit' : ''
        }`}
        style={{
          borderStyle: 'dashed',
          borderWidth: '1px',
        }}
      />

      {/* Reactive acoustic ring */}
      <div
        className={`absolute inset-5 rounded-full border ${ringColor} transition-transform duration-150`}
        style={{ transform: `scale(${dynamicScale})` }}
      />

      {/* Sculpted glass prism core */}
      <div
        className={`relative ${coreSize} rounded-full overflow-hidden ring-1 ring-white/20 shadow-lg shadow-indigo-950/50 transition-transform duration-150`}
        style={{ transform: `scale(${1 + clamped * 0.08})` }}
      >
        {!imgError ? (
          <img
            src={FIHA_AVATAR_SRC}
            alt="Fiha AI core visual"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-indigo-600 via-violet-600 to-sky-600" />
        )}
      </div>
    </div>
  );
}
