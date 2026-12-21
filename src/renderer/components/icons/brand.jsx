/**
 * Brand marks: the Novus identity plus real, full-colour browser logos.
 *
 * simple-icons dropped the browser marks and only ships single-colour
 * silhouettes, so Chrome / Edge / Internet Explorer are drawn here from their
 * actual geometry (three 120° colour sectors around the white hub + blue core,
 * the Edge "e" ribbon, the IE "e" with orbit sweep) while Opera, Opera GX,
 * Firefox and Brave use their official silhouettes painted with brand ramps.
 *
 * Everything is inline vector: 16px in the sidebar, 44px on the settings page,
 * zero network requests, works offline.
 */

import { useId } from 'react';
import braveSvg from 'simple-icons/icons/brave.svg?raw';
import firefoxBrowserSvg from 'simple-icons/icons/firefoxbrowser.svg?raw';
import operaGxSvg from 'simple-icons/icons/operagx.svg?raw';
import operaSvg from 'simple-icons/icons/opera.svg?raw';
import vivaldiSvg from 'simple-icons/icons/vivaldi.svg?raw';
import { cn } from '../../lib/cn';
import { tNow } from '../../lib/i18n';

/** Pull the single path out of a simple-icons svg document. */
const pathOf = (svg) => /<path[^>]*\sd="([^"]+)"/.exec(svg)?.[1] ?? '';

const SILHOUETTES = {
  opera: pathOf(operaSvg),
  operagx: pathOf(operaGxSvg),
  firefox: pathOf(firefoxBrowserSvg),
  brave: pathOf(braveSvg),
  vivaldi: pathOf(vivaldiSvg),
};

function svgBase(size, className, title) {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    role: 'img',
    'aria-label': title,
    className: cn('shrink-0', className),
    xmlns: 'http://www.w3.org/2000/svg',
  };
}

/* --------------------------------------------------------------------------
 * Novus identity
 * ----------------------------------------------------------------------- */

/**
 * Novus mark: gradient plate, a rising "N", and the node inherited from Novus
 * Stream's meridian glyph so the two products read as one family.
 */
export function NovusMark({ size = 28, className, title = 'Novus' }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const gid = `novusPlate${uid}`;
  return (
    <svg {...svgBase(size, className, title)} viewBox="0 0 48 48">
      <defs>
        <linearGradient id={gid} x1="5" y1="45" x2="43" y2="3" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#4f33e8" />
          <stop offset="0.42" stopColor="#9333ea" />
          <stop offset="1" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      <rect x="1.6" y="1.6" width="44.8" height="44.8" rx="13.4" fill={`url(#${gid})`} />
      <rect
        x="1.6"
        y="1.6"
        width="44.8"
        height="44.8"
        rx="13.4"
        fill="none"
        stroke="#fff"
        strokeOpacity="0.24"
        strokeWidth="1.4"
      />
      <path
        d="M14.6 34.6V15.1c0-1.1 1.4-1.7 2.2-.9l15.2 15.4c.8.8.2 2.1-.9 2.1"
        fill="none"
        stroke="#fff"
        strokeOpacity="0.35"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M14.6 34.6V15.1c0-1.1 1.4-1.7 2.2-.9l15.2 15.4c.8.8.2 2.1-.9 2.1"
        fill="none"
        stroke="#fff"
        strokeWidth="4.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M33.4 13.4V22" fill="none" stroke="#fff" strokeWidth="4.4" strokeLinecap="round" />
      <circle cx="33.4" cy="13.4" r="3.1" fill="#e9fbff" />
    </svg>
  );
}

/** Novus Stream's own meridian glyph, reused verbatim from the product brand. */
export function StreamMark({ size = 20, className, title = 'Novus Stream' }) {
  return (
    <svg {...svgBase(size, className, title)} viewBox="0 0 48 48" fill="none">
      <g stroke="currentColor" strokeLinecap="round">
        <path d="M32.866 12.653A14.4 14.4 0 1 1 24.503 9.609" strokeWidth="3" />
        <ellipse cx="24" cy="24" rx="5.8" ry="10.8" strokeWidth="2.8" transform="rotate(20 24 24)" />
      </g>
      <circle cx="28.925" cy="10.468" r="3.7" fill="currentColor" />
    </svg>
  );
}

/* --------------------------------------------------------------------------
 * Browsers
 * ----------------------------------------------------------------------- */

/** Google Chrome: three brand sectors, white hub, blue core. */
export function ChromeMark({ size = 20, className, title = 'Google Chrome' }) {
  return (
    <svg {...svgBase(size, className, title)}>
      <path d="M12 12 2.474 6.5A11 11 0 0 1 21.526 6.5Z" fill="#EA4335" />
      <path d="M12 12 21.526 6.5A11 11 0 0 1 12 23Z" fill="#FBBC05" />
      <path d="M12 12 12 23A11 11 0 0 1 2.474 6.5Z" fill="#34A853" />
      <circle cx="12" cy="12" r="6.1" fill="#fff" />
      <circle cx="12" cy="12" r="4.5" fill="#4285F4" />
    </svg>
  );
}

/** Microsoft Edge: the "e" ribbon with its teal-to-blue ramp and tail. */
export function EdgeMark({ size = 20, className, title = 'Microsoft Edge' }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const gid = `edgeRibbon${uid}`;
  const tid = `edgeTail${uid}`;
  return (
    <svg {...svgBase(size, className, title)}>
      <defs>
        <linearGradient id={gid} x1="3" y1="6" x2="21" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#37c2f0" />
          <stop offset="0.55" stopColor="#1a8ddb" />
          <stop offset="1" stopColor="#0a53b5" />
        </linearGradient>
        <linearGradient id={tid} x1="8" y1="14" x2="22" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#3ee0b0" />
          <stop offset="1" stopColor="#1a8ddb" />
        </linearGradient>
      </defs>
      <path
        d="M4.1 9.2A8.9 8.9 0 0 1 20.6 11.4"
        fill="none"
        stroke={`url(#${gid})`}
        strokeWidth="4.1"
        strokeLinecap="round"
      />
      <path
        d="M20.9 13.2A8.9 8.9 0 0 1 6.4 20.4"
        fill="none"
        stroke={`url(#${gid})`}
        strokeWidth="4.1"
        strokeLinecap="round"
      />
      <path d="M5.6 13.1h12.1" stroke={`url(#${tid})`} strokeWidth="3.4" strokeLinecap="round" />
      <circle cx="18.9" cy="18.6" r="2.5" fill="#3ee0b0" opacity="0.9" />
    </svg>
  );
}

/** Internet Explorer: blue "e" with the orbiting sweep. */
export function IEMark({ size = 20, className, title = 'Internet Explorer' }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const gid = `ieBody${uid}`;
  return (
    <svg {...svgBase(size, className, title)}>
      <defs>
        <linearGradient id={gid} x1="4" y1="4" x2="20" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#4fc3f7" />
          <stop offset="1" stopColor="#0d47a1" />
        </linearGradient>
      </defs>
      <path
        d="M5.4 9.6A7.4 7.4 0 1 1 12 19.4c-3.2 0-5.6-1.6-6.6-3.9"
        fill="none"
        stroke={`url(#${gid})`}
        strokeWidth="3.6"
        strokeLinecap="round"
      />
      <path d="M5.2 12.4h13.4" stroke={`url(#${gid})`} strokeWidth="2.6" strokeLinecap="round" />
      <ellipse
        cx="12"
        cy="14.2"
        rx="10.4"
        ry="4.4"
        fill="none"
        stroke="#8ce0ff"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeDasharray="14 40"
        transform="rotate(-16 12 14.2)"
        opacity="0.95"
      />
    </svg>
  );
}

/** Single-colour silhouette on a brand plate (Opera, Opera GX, Firefox, ...). */
function SilhouetteMark({ path, plate, fg, gradient, title, size, className }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const gid = `sil${uid}`;
  return (
    <svg {...svgBase(size, className, title)}>
      <defs>
        <linearGradient id={gid} x1="0" y1="24" x2="24" y2="0" gradientUnits="userSpaceOnUse">
          {(gradient ?? [[0, fg]]).map(([offset, color]) => (
            <stop key={offset} offset={offset} stopColor={color} />
          ))}
        </linearGradient>
      </defs>
      {plate ? <rect x="0.6" y="0.6" width="22.8" height="22.8" rx="6.4" fill={plate} /> : null}
      <path d={path} fill={`url(#${gid})`} transform={plate ? 'translate(12 12) scale(0.92) translate(-12 -12)' : undefined} />
    </svg>
  );
}

const BROWSER_STYLES = [
  {
    match: (b) => /gx/i.test(`${b.name ?? ''} ${b.id ?? ''}`),
    title: 'Opera GX',
    render: (p) => (
      <SilhouetteMark {...p} path={SILHOUETTES.operagx} plate="#1b1e27" fg="#ff1b2d" gradient={[[0, '#ff1b2d'], [1, '#ff6a3d']]} />
    ),
  },
  {
    match: (b) => /opera/.test(`${b.name ?? ''} ${b.id ?? ''} ${b.exeName ?? ''}`),
    title: 'Opera',
    render: (p) => <SilhouetteMark {...p} path={SILHOUETTES.opera} plate="#fff3f4" fg="#ff1b2d" gradient={[[0, '#ff1b2d'], [1, '#a30d19']]} />,
  },
  {
    match: (b) => /chrom|browser$/.test(`${b.id ?? ''} ${b.exeName ?? ''}`) && !/edge/i.test(`${b.id ?? ''}`),
    title: 'Google Chrome',
    render: (p) => <ChromeMark {...p} />,
  },
  {
    match: (b) => /edge|msedge/.test(`${b.id ?? ''} ${b.exeName ?? ''} ${b.name ?? ''}`),
    title: 'Microsoft Edge',
    render: (p) => <EdgeMark {...p} />,
  },
  {
    match: (b) => /explorer|iexplore|trident/.test(`${b.id ?? ''} ${b.family ?? ''} ${b.exeName ?? ''}`),
    title: 'Internet Explorer',
    render: (p) => <IEMark {...p} />,
  },
  {
    match: (b) => /firefox/.test(`${b.id ?? ''} ${b.exeName ?? ''}`),
    title: 'Mozilla Firefox',
    render: (p) => (
      <SilhouetteMark
        {...p}
        path={SILHOUETTES.firefox}
        plate="#1c1a2e"
        fg="#ff9500"
        gradient={[[0, '#ffb03a'], [0.5, '#ff5c1a'], [1, '#a821c6']]}
      />
    ),
  },
  {
    match: (b) => /brave/.test(`${b.id ?? ''} ${b.exeName ?? ''}`),
    title: 'Brave',
    render: (p) => <SilhouetteMark {...p} path={SILHOUETTES.brave} plate="#fff5f0" fg="#fb541b" gradient={[[0, '#ff8a50'], [1, '#e33a10']]} />,
  },
  {
    match: (b) => /vivaldi/.test(`${b.id ?? ''} ${b.exeName ?? ''}`),
    title: 'Vivaldi',
    render: (p) => <SilhouetteMark {...p} path={SILHOUETTES.vivaldi} plate="#1f1f1f" fg="#ef3939" gradient={[[0, '#ff6b6b'], [1, '#c92020']]} />,
  },
];

/** Pick the right real logo for a detected browser record. */
export function BrowserLogo({ browser, size = 18, className }) {
  const props = { size, className, title: browser?.name ?? tNow('nav.browser.title') };
  for (const style of BROWSER_STYLES) {
    if (browser && style.match(browser)) return style.render({ ...props, title: browser.name ?? style.title });
  }
  return <Monogram text={browser?.name ?? '?'} seed={browser?.id ?? 'browser'} size={size} className={className} />;
}

/* --------------------------------------------------------------------------
 * Shared fallbacks
 * ----------------------------------------------------------------------- */

const MONOGRAM_HUES = [262, 195, 330, 152, 28, 218, 355, 96];

/** Deterministic coloured initial tile, used when no real logo is known. */
export function Monogram({ text = '?', seed = '', size = 20, className, rounded = 'rounded-lg' }) {
  const letter = String(text).trim().charAt(0).toUpperCase() || '?';
  let hash = 0;
  for (const ch of `${seed}${letter}`) hash = (hash * 31 + ch.charCodeAt(0)) % 9973;
  const hue = MONOGRAM_HUES[hash % MONOGRAM_HUES.length];
  return (
    <span
      className={cn('grid place-items-center font-semibold text-white/95', rounded, className)}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(9, Math.round(size * 0.46)),
        background: `linear-gradient(140deg, hsl(${hue} 72% 46%), hsl(${(hue + 34) % 360} 78% 34%))`,
        boxShadow: 'inset 0 0 0 1px rgb(255 255 255 / 0.14)',
      }}
      aria-label={String(text)}
      role="img"
    >
      {letter}
    </span>
  );
}

export { SILHOUETTES };
