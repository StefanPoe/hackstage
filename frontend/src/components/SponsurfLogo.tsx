interface SponsurfLogoProps {
  className?: string;
}

export function SponsurfLogo({ className = "h-7 w-auto object-contain" }: SponsurfLogoProps) {
  return <img src="/sponsurf-logo.png" alt="SPONSURF" className={className} />;
}
