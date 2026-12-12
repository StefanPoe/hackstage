interface SponsurfLogoProps {
  className?: string;
}

export function SponsurfLogo({ className = "h-7 w-7" }: SponsurfLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 40 40"
      fill="none"
      className={className}
      aria-label="SPONSURF logo"
    >
      <defs>
        <linearGradient id="ssFrameBg" x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#22242E" />
          <stop offset="55%" stopColor="#121319" />
          <stop offset="100%" stopColor="#0B0C10" />
        </linearGradient>
        <linearGradient id="ssFrameStroke" x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E2E8F0" stopOpacity="0.55" />
          <stop offset="50%" stopColor="#818CF8" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#A78BFA" stopOpacity="0.5" />
        </linearGradient>
        <linearGradient id="ssWaveTop" x1="8" y1="10" x2="32" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F8FAFC" />
          <stop offset="45%" stopColor="#93C5FD" />
          <stop offset="100%" stopColor="#3B82F6" />
        </linearGradient>
        <linearGradient id="ssWaveBottom" x1="8" y1="20" x2="32" y2="31" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6366F1" />
          <stop offset="55%" stopColor="#A78BFA" />
          <stop offset="100%" stopColor="#E9D5FF" />
        </linearGradient>
      </defs>

      <rect
        x="1.25"
        y="1.25"
        width="37.5"
        height="37.5"
        rx="9"
        fill="url(#ssFrameBg)"
        stroke="url(#ssFrameStroke)"
        strokeWidth="1.25"
      />

      <path
        d="M11.5 19.2C11.5 13.6 15.8 10 21.8 10C25.8 10 28.7 11.7 30.2 14.3C27.9 13.2 25.1 13.1 22.4 14C19.2 15 17.6 16.8 18.8 18.2C19.8 19.3 22.8 19.2 25.8 20.1C22.2 20.6 17.5 21.1 14.4 20.4C12.7 20 11.5 19.7 11.5 19.2Z"
        fill="url(#ssWaveTop)"
      />

      <path
        d="M28.5 20.8C28.5 26.4 24.2 30 18.2 30C14.2 30 11.3 28.3 9.8 25.7C12.1 26.8 14.9 26.9 17.6 26C20.8 25 22.4 23.2 21.2 21.8C20.2 20.7 17.2 20.8 14.2 19.9C17.8 19.4 22.5 18.9 25.6 19.6C27.3 20 28.5 20.3 28.5 20.8Z"
        fill="url(#ssWaveBottom)"
      />

      <path
        d="M15.2 13.4C17.2 11.7 20.1 11.1 23.4 11.3"
        stroke="#FFFFFF"
        strokeOpacity="0.7"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
    </svg>
  );
}
