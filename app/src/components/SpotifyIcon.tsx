import { cn } from "@/lib/utils";

/** Spotify, where the app means it: a green disc with three sound arcs. */
export function SpotifyIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("shrink-0", className)}>
      <circle cx="12" cy="12" r="11" fill="#1DB954" />
      <path d="M6.5 9.2c3.8-1.1 8-.8 11.2.9M7.2 12.4c3.1-.9 6.5-.6 9.2.8M7.9 15.4c2.4-.6 5-.4 7 .7" fill="none" stroke="#0b0b0b" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
