const paths = {
  client: 'M2 3h12v8H2z M5 14h6 M8 11v3',
  draft: 'M8 2l5 2v4c0 2.6-2.5 4.8-5 6-2.5-1.2-5-3.4-5-6V4z M6 8l1.5 1.5L10 7',
  overlay: 'M2 3h12v10H2z M7 7h5v4H7z',
  settings: 'M2 4h12 M2 8h12 M2 12h12 M5 2.5v3 M11 6.5v3 M7 10.5v3',
  refresh: 'M13 6a5 5 0 1 0 0 4 M13 2.5V6H9.5',
  search: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z M10.5 10.5l3 3',
  inspector: 'M2 3h12v10H2z M10 3v10',
  player:
    'M8 2.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z M3 13.5v-.5a5 4 0 0 1 10 0v.5',
  ban: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z M4.2 4.2l7.6 7.6',
  clock: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z M8 5v3l2 1',
  density: 'M3 4h10 M3 8h10 M3 12h10',
  close: 'M4 4l8 8m0-8-8 8',
  check: 'M3.5 8l3 3 6-6',
};

export type IconName = keyof typeof paths;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
