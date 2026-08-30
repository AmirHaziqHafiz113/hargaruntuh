/**
 * Small hand-written line icons for the admin shell — deliberately NOT an
 * icon library dependency (task's own "do not add a huge dependency just
 * for icons" instruction). Each is a plain, minimal SVG using basic
 * shapes/strokes; every icon accepts `className` so callers control size
 * via `h-*`/`w-*` utilities (no hardcoded pixel dimensions), and every
 * icon is `aria-hidden` — the adjacent nav label is always the accessible
 * name (task's own "icon-only controls have accessible labels" — the
 * label text is what satisfies that, not the icon).
 */

import type { SVGProps } from "react";

function IconBase(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    />
  );
}

export function DashboardIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconBase {...props}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.2" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.2" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.2" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.2" />
    </IconBase>
  );
}

export function DealsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconBase {...props}>
      <path d="M11.5 3.5h6a1 1 0 0 1 1 1v6a1 1 0 0 1-.3.7l-8 8a1 1 0 0 1-1.4 0l-6-6a1 1 0 0 1 0-1.4l8-8a1 1 0 0 1 .7-.3Z" />
      <circle cx="15.5" cy="7.5" r="1.3" />
    </IconBase>
  );
}

export function ProductsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconBase {...props}>
      <path d="M3.5 7.5 12 3.5l8.5 4v9L12 20.5l-8.5-4Z" />
      <path d="M3.5 7.5 12 11.5l8.5-4" />
      <path d="M12 11.5v9" />
    </IconBase>
  );
}

export function ListingsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconBase {...props}>
      <path d="M5 6.5h14M5 12h14M5 17.5h9" />
    </IconBase>
  );
}

export function MerchantsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconBase {...props}>
      <path d="M4 9.5 5.5 4h13L20 9.5" />
      <path d="M4 9.5v9a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-9" />
      <path d="M4 9.5h16" />
      <path d="M10 19.5v-5h4v5" />
    </IconBase>
  );
}

export function ImportsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconBase {...props}>
      <path d="M12 3.5v11" />
      <path d="M8 10.5 12 14.5 16 10.5" />
      <path d="M4.5 16.5v3a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-3" />
    </IconBase>
  );
}

export function SourcesIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconBase {...props}>
      <ellipse cx="12" cy="6" rx="7" ry="2.5" />
      <path d="M5 6v6c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6" />
      <path d="M5 12v6c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-6" />
    </IconBase>
  );
}

export function OperationsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconBase {...props}>
      <path d="M3.5 12.5h4l2-6 4 11 2-8 1.5 3h3.5" />
    </IconBase>
  );
}

export function AnalyticsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconBase {...props}>
      <path d="M5 20V10M12 20V4M19 20v-7" />
      <path d="M3.5 20.5h17" />
    </IconBase>
  );
}

export function SocialIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconBase {...props}>
      <path d="M4 4.5 20 12 4 19.5l2.5-7.5Z" />
      <path d="M6.5 12H13" />
    </IconBase>
  );
}

export function AlertsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconBase {...props}>
      <path d="M12 3.5a5.5 5.5 0 0 0-5.5 5.5v3l-1.5 3.5h14L17.5 12V9A5.5 5.5 0 0 0 12 3.5Z" />
      <path d="M10 19.5a2 2 0 0 0 4 0" />
    </IconBase>
  );
}

export function MenuIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconBase {...props}>
      <path d="M4 6.5h16M4 12h16M4 17.5h16" />
    </IconBase>
  );
}

export function CloseIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconBase {...props}>
      <path d="M5.5 5.5 18.5 18.5M18.5 5.5 5.5 18.5" />
    </IconBase>
  );
}

export function ChevronDownIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <IconBase {...props}>
      <path d="M6 9.5 12 15l6-5.5" />
    </IconBase>
  );
}
