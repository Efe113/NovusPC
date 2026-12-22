/**
 * The single icon entry point for the app.
 *
 *   <Icon name="rocket" />          one of the 500 pack icons
 *   <BrandLogo slug="youtube" />    real favicon-style brand tile
 *   <SiteLogo url={link.url} />     resolves a hostname to its real logo
 *   <EngineLogo engine={e} />       search-engine logo
 *   <BrowserLogo browser={b} />     real browser mark
 *
 * Anything unknown degrades to a deterministic monogram instead of a blank box.
 */

import { BRAND_LOGOS, brandForHost } from './logos';
import { ENGINE_LOGOS } from './engine-logos';
import { NOVUS_ICONS } from './novus-set';
import { BrowserLogo, ChromeMark, EdgeMark, IEMark, Monogram, NovusMark, StreamMark } from './brand';
import { cn } from '../../lib/cn';
import { hostname } from '../../lib/format';

/**
 * @param {{ name: string, size?: number, className?: string, strokeWidth?: number }} props
 */
export function Icon({ name, size = 16, className, strokeWidth = 1.9, ...rest }) {
  const Cmp = NOVUS_ICONS[name];
  if (!Cmp) {
    return <Monogram text={String(name ?? '?').charAt(0)} seed={String(name)} size={size} className={className} />;
  }
  return <Cmp size={size} strokeWidth={strokeWidth} className={cn('shrink-0', className)} aria-hidden {...rest} />;
}

/** Real brand logo rendered as a favicon-style tile. */
export function BrandLogo({ slug, size = 20, className, rounded = 'rounded-[28%]' }) {
  const brand = slug ? BRAND_LOGOS[slug] : null;
  if (!brand?.path) {
    return <Monogram text={slug ?? '?'} seed={slug} size={size} className={className} rounded={rounded} />;
  }
  return (
    <span
      className={cn('grid shrink-0 place-items-center overflow-hidden', rounded, className)}
      style={{
        width: size,
        height: size,
        background: brand.bg,
        boxShadow: 'inset 0 0 0 1px rgb(255 255 255 / 0.16)',
      }}
      role="img"
      aria-label={brand.title}
      title={brand.title}
    >
      <svg width={Math.round(size * 0.72)} height={Math.round(size * 0.72)} viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
        <path d={brand.path} fill={brand.fg} />
      </svg>
    </span>
  );
}

/** Link card logo: real brand when known, monogram otherwise. */
export function SiteLogo({ url, title, host, size = 20, className, rounded }) {
  const slug = brandForHost(host ?? hostname(url));
  if (slug) return <BrandLogo slug={slug} size={size} className={className} rounded={rounded} />;
  return <Monogram text={title || url} seed={url ?? title} size={size} className={className} rounded={rounded} />;
}

/**
 * Search engine logo: the engine's own brand file under `assets/engines/`, then the brand of whatever
 * host a hand added engine points at, and only then the deterministic letter tile.
 */
export function EngineLogo({ engine, size = 18, className }) {
  const src = engine?.id ? ENGINE_LOGOS[String(engine.id).toLowerCase()] : null;
  if (src) {
    const label = engine?.name ?? engine?.id;
    return (
      <img
        src={src}
        alt={label}
        title={label}
        width={size}
        height={size}
        draggable={false}
        data-engine-logo={engine.id}
        className={cn('shrink-0 select-none', className)}
        style={{ width: size, height: size }}
      />
    );
  }
  const slug = brandForHost(hostname(engine?.template));
  if (slug) return <BrandLogo slug={slug} size={size} className={className} />;
  return <Monogram text={engine?.name ?? engine?.id} seed={engine?.id} size={size} className={className} />;
}

export { BrowserLogo, ChromeMark, EdgeMark, IEMark, Monogram, NovusMark, StreamMark };
export { BRAND_LOGOS, brandForHost } from './logos';
export { NOVUS_ICONS, NOVUS_ICON_LIST, NOVUS_ICON_GROUPS, NOVUS_ICON_COUNT } from './novus-set';
