import React from "react";

/**
 * Corner flourishes in Heritage Veranda style (matching Admin KPI & KDS tickets).
 */
export function CornerOrnaments({
  color = "#B0894C",
  size = 16,
  opacity = 0.55,
}: {
  color?: string;
  size?: number;
  opacity?: number;
}) {
  return (
    <>
      <svg
        aria-hidden="true"
        width={size}
        height={size}
        viewBox="0 0 20 20"
        fill="none"
        className="pointer-events-none absolute top-1.5 left-1.5"
        style={{ opacity }}
      >
        <path d="M2 14V4a2 2 0 0 1 2-2h10" stroke={color} strokeWidth="1.5" />
        <path d="M5 10V6a1 1 0 0 1 1-1h4" stroke={color} strokeWidth="1" />
      </svg>
      <svg
        aria-hidden="true"
        width={size}
        height={size}
        viewBox="0 0 20 20"
        fill="none"
        className="pointer-events-none absolute top-1.5 right-1.5"
        style={{ opacity }}
      >
        <path d="M6 2h10a2 2 0 0 1 2 2v10" stroke={color} strokeWidth="1.5" />
        <path d="M10 5h4a1 1 0 0 1 1 1v4" stroke={color} strokeWidth="1" />
      </svg>
      <svg
        aria-hidden="true"
        width={size}
        height={size}
        viewBox="0 0 20 20"
        fill="none"
        className="pointer-events-none absolute bottom-1.5 left-1.5"
        style={{ opacity }}
      >
        <path d="M2 6v10a2 2 0 0 0 2 2h10" stroke={color} strokeWidth="1.5" />
        <path d="M5 10v4a1 1 0 0 0 1 1h4" stroke={color} strokeWidth="1" />
      </svg>
      <svg
        aria-hidden="true"
        width={size}
        height={size}
        viewBox="0 0 20 20"
        fill="none"
        className="pointer-events-none absolute bottom-1.5 right-1.5"
        style={{ opacity }}
      >
        <path d="M18 6v10a2 2 0 0 1-2 2H6" stroke={color} strokeWidth="1.5" />
        <path d="M15 10v4a1 1 0 0 1-1 1h-4" stroke={color} strokeWidth="1" />
      </svg>
    </>
  );
}

export function RosterDivider({ className = "" }: { className?: string }) {
  return (
    <div className={`flex items-center gap-2 ${className}`} aria-hidden="true">
      <div className="h-[1px] flex-1 bg-[#B0894C]/35" />
      <svg width="24" height="10" viewBox="0 0 24 10" fill="none">
        <path d="M2 5L7 1L12 5L7 9L2 5Z" stroke="#B0894C" strokeWidth="1.2" />
        <path d="M12 5L17 1L22 5L17 9L12 5Z" stroke="#B0894C" strokeWidth="1.2" />
      </svg>
      <div className="h-[1px] flex-1 bg-[#B0894C]/35" />
    </div>
  );
}

export function HeritageCard({
  children,
  className = "",
  ornaments = false,
}: {
  children: React.ReactNode;
  className?: string;
  ornaments?: boolean;
}) {
  return (
    <div className={`card-heritage relative ${className}`}>
      {ornaments ? <CornerOrnaments /> : null}
      {children}
    </div>
  );
}

export function BrandLogoBadge({
  size = "md",
  showTagline = false,
  light = false,
}: {
  size?: "sm" | "md" | "lg";
  showTagline?: boolean;
  light?: boolean;
}) {
  const imgSize = size === "lg" ? "h-16 w-16" : size === "sm" ? "h-8 w-8" : "h-10 w-10";
  const titleSize =
    size === "lg" ? "text-2xl tracking-[0.14em]" : size === "sm" ? "text-base tracking-[0.1em]" : "text-xl tracking-[0.12em]";

  return (
    <div className="inline-flex items-center gap-2.5">
      <img
        src="/brand/teras-rasa-logo.jpg"
        alt="Logo Teras Rasa Warisan Nusantara"
        className={`${imgSize} rounded-xl border border-[#B0894C]/60 object-cover shadow-xs`}
      />
      <div className="leading-tight">
        <div
          className={`font-editorial font-bold ${titleSize} ${
            light ? "text-[#FAF6F0]" : "text-[#3B281E]"
          }`}
        >
          TERAS RASA
        </div>
        {showTagline ? (
          <div
            className={`text-[10px] font-semibold tracking-[0.22em] uppercase ${
              light ? "text-[#D9C096]" : "text-[#B0894C]"
            }`}
          >
            Warisan Nusantara
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function NusantaraEmblem({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2L14.5 9.5L22 12L14.5 14.5L12 22L9.5 14.5L2 12L9.5 9.5L12 2Z"
        stroke="#B0894C"
        strokeWidth="1.5"
      />
      <circle cx="12" cy="12" r="2.2" fill="#B0894C" />
    </svg>
  );
}
