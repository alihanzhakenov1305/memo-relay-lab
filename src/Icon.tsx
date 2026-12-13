import type { ReactNode } from 'react';
export function Icon({
  name,
  size = 16,
}: {
  name: 'logo' | 'upload' | 'download' | 'arrow' | 'check' | 'minus' | 'shield' | 'plus' | 'copy';
  size?: number;
}) {
  const paths: Record<typeof name, ReactNode> = {
    logo: (
      <>
        <path d="M3 7h11m-4-4 4 4-4 4M21 17H10m4-4-4 4 4 4" />
        <circle cx="4" cy="17" r="1.5" />
        <circle cx="20" cy="7" r="1.5" />
      </>
    ),
    upload: (
      <>
        <path d="M12 16V4m-5 5 5-5 5 5M4 15v5h16v-5" />
      </>
    ),
    download: (
      <>
        <path d="M12 4v12m-5-5 5 5 5-5M4 16v4h16v-4" />
      </>
    ),
    arrow: <path d="M4 12h15m-6-6 6 6-6 6" />,
    check: <path d="m5 12 4 4L19 6" />,
    minus: <path d="M6 12h12" />,
    shield: <path d="M12 22s7-4 7-10V5l-7-3-7 3v7c0 6 7 10 7 10Z" />,
    plus: <path d="M12 5v14M5 12h14" />,
    copy: (
      <>
        <rect x="8" y="8" width="12" height="12" rx="2" />
        <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
      </>
    ),
  };
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}
