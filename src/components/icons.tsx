import type { ReactNode } from "react";

/** One outline set: Lucide shapes (ISC licence), 20px with a 2px stroke. Always decorative, so label the control. */
const icon = (shape: ReactNode) =>
  function Icon({ className = "" }: { className?: string }) {
    return (
      <svg aria-hidden viewBox="0 0 24 24" className={`size-5 shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {shape}
      </svg>
    );
  };

export const Check = icon(<path d="M20 6 9 17l-5-5" />);
export const Cross = icon(<path d="M18 6 6 18M6 6l12 12" />);
export const Pencil = icon(<path d="M21.2 6.8a1 1 0 0 0-4-4L3.8 16.2a2 2 0 0 0-.5.8L2 21.4a.5.5 0 0 0 .6.6L7 20.7a2 2 0 0 0 .8-.5zM15 5l4 4" />);
export const Trash = icon(<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6" />);
export const Plus = icon(<path d="M5 12h14M12 5v14" />);
export const Minus = icon(<path d="M5 12h14" />);
export const ChevronRight = icon(<path d="m9 18 6-6-6-6" />);
export const ArrowLeft = icon(<path d="m12 19-7-7 7-7M19 12H5" />);
export const ArrowUp = icon(<path d="m5 12 7-7 7 7M12 19V5" />);
export const Star = icon(<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8-6.2-3.2L5.8 21 7 14.2 2 9.3l6.9-1z" />);
export const Stop = icon(<rect x="6" y="6" width="12" height="12" rx="2" />);
export const Mic = icon(
  <>
    <rect x="9" y="2" width="6" height="13" rx="3" />
    <path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3" />
  </>,
);
