import { BotanicalTitleCrest } from './BotanicalIcons';

interface TitleOverlayProps {
  onStart: () => void;
}

export function TitleOverlay({ onStart }: TitleOverlayProps) {
  return (
    <div
      className="fixed inset-0 z-20 flex flex-col justify-between items-center pointer-events-none"
      style={{
        background:
          'radial-gradient(ellipse 68% 58% at 50% 44%, rgba(0,0,0,0.82) 0%, rgba(0,0,0,0.42) 60%, rgba(0,0,0,0.16) 100%)',
      }}
    >
      {/* Top breathing space */}
      <div className="h-12" />

      {/* Center Botanical Title Lockup over calm negative space */}
      <div className="flex flex-col items-center text-center px-6 max-w-xl pointer-events-auto">
        <BotanicalTitleCrest className="w-44 h-16 mb-2" />

        <h1
          className="font-display text-6xl sm:text-7xl md:text-8xl font-semibold tracking-[0.06em] text-[#f4f8f1] leading-none hud-text-shadow"
          style={{ textWrap: 'balance' }}
        >
          VERDANT
        </h1>

        <p className="mt-4 text-sm sm:text-base text-[#cfe0cc] tracking-wide font-normal hud-text-shadow max-w-md">
          A living 3D botanical sanctuary rendered in real-time full-color ASCII
        </p>

        <p className="mt-2.5 font-mono-tech text-[11px] sm:text-xs text-[#9cb898] tracking-wide hud-text-shadow">
          Part towering blooms · Plant 6 species · Discover 5 clearings · Day-to-night cycle
        </p>

        <div className="mt-8">
          <button
            type="button"
            data-start="true"
            onClick={(e) => {
              e.currentTarget.blur();
              onStart();
            }}
            className="px-9 py-3.5 text-sm sm:text-base font-medium tracking-[0.08em] uppercase bg-[#e8f2e4] text-[#080c08] rounded-md border border-[#f5fbf3] hover:bg-[#ffffff] active:scale-[0.98] transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#a3e635] cursor-pointer whitespace-nowrap shrink-0"
            style={{ boxShadow: '0 8px 32px rgba(0, 0, 0, 0.85)' }}
          >
            Enter Garden
          </button>
        </div>
      </div>

      {/* Single flat borderless inline control hint over subtle bottom contrast scrim */}
      <div
        className="w-full pt-10 pb-6 px-4 text-center"
        style={{
          background: 'linear-gradient(to top, rgba(0,0,0,0.92) 0%, rgba(0,0,0,0.68) 55%, rgba(0,0,0,0) 100%)',
        }}
      >
        <p className="font-mono-tech text-xs sm:text-[13px] text-[#dcead9] tracking-wide hud-text-shadow">
          WASD / Arrows Move · Mouse Look · Click / E Plant · 1–6 Species · T Time · H Guide · Tab Map · Esc Pause
        </p>
      </div>
    </div>
  );
}
