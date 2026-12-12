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
        <linearGradient id="ssBg" x1="2" y1="2" x2="38" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#282F2B" />
          <stop offset="100%" stopColor="#171B19" />
        </linearGradient>
        <linearGradient id="ssBorder" x1="2" y1="2" x2="38" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7C98B3" stopOpacity="0.7" />
          <stop offset="50%" stopColor="#F9A03F" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#80D39B" stopOpacity="0.7" />
        </linearGradient>
        <linearGradient id="ssTopWave" x1="8" y1="8" x2="31" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#A8C1D8" />
          <stop offset="100%" stopColor="#7C98B3" />
        </linearGradient>
        <linearGradient id="ssBotWave" x1="32" y1="32" x2="9" y2="19" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#A7E6BA" />
          <stop offset="100%" stopColor="#80D39B" />
        </linearGradient>
      </defs>

      <rect
        x="1.25"
        y="1.25"
        width="37.5"
        height="37.5"
        rx="9"
        fill="url(#ssBg)"
        stroke="url(#ssBorder)"
        strokeWidth="1.25"
      />

      {/* Top wave curling right (upper S) */}
      <path
        d="M11 18.8C10.8 12.6 15.6 8.2 22.2 8.2C26.4 8.2 29.6 10.1 31.2 13.4C29.7 12.1 27.6 11.4 25.1 11.6C27.1 12.8 28.2 14.5 27.9 16.4C26.2 14.3 23.8 13.5 20.9 14C17.8 14.5 16.4 16.4 17.5 17.9C18.5 19.2 21.5 19.3 25.4 20.2C21.1 21 15.6 21.3 11 18.8Z"
        fill="url(#ssTopWave)"
      />

      {/* Opposite bottom wave curling left (lower S) */}
      <path
        d="M29 21.2C29.2 27.4 24.4 31.8 17.8 31.8C13.6 31.8 10.4 29.9 8.8 26.6C10.3 27.9 12.4 28.6 14.9 28.4C12.9 27.2 11.8 25.5 12.1 23.6C13.8 25.7 16.2 26.5 19.1 26C22.2 25.5 23.6 23.6 22.5 22.1C21.5 20.8 18.5 20.7 14.6 19.8C18.9 19 24.4 18.7 29 21.2Z"
        fill="url(#ssBotWave)"
      />

      <path
        d="M14.8 12.2C17.2 10.1 20.4 9.5 23.8 9.8"
        stroke="#F9A03F"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <circle cx="20" cy="20" r="1.4" fill="#F9A03F" />
    </svg>
  );
}
