// Icons and small pictures of the phone as they look right now: the theme's
// own file, or a stand-in for the one HyperOS shows without it.
import type { CSSProperties } from 'react';
import { resourceUrl } from '../../lib/api';
import type { KnownApp } from '../../lib/appCatalog';
import { inkFor } from '../../lib/iconMaker';
import { GLYPHS, type GlyphId } from '../../lib/glyphs';
import type { PictureItem } from '../../lib/pictureCatalog';
import type { FileInfo } from '../../lib/types';

export const urlOf = (file: FileInfo) => resourceUrl('main', file.path, file.rev);

/** A one-colour symbol. */
export function GlyphArt({ glyph, color = 'currentColor', weight = 2, style }: { glyph: GlyphId; color?: string; weight?: number; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ display: 'block', width: '100%', height: '100%', ...style }}>
      <path d={GLYPHS[glyph].join('')} />
    </svg>
  );
}

/** A picture filling its box without being distorted; `tint` paints its shape in one colour, as HyperOS does with some. */
export function FileArt({ file, tint, style }: { file: FileInfo; tint?: string; style?: CSSProperties }) {
  if (!tint) return <img src={urlOf(file)} alt="" draggable={false} style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain', ...style }} />;
  const mask = `url("${urlOf(file)}&surface") center / contain no-repeat`;
  return <span style={{ display: 'block', width: '100%', height: '100%', background: tint, WebkitMask: mask, mask, ...style }} />;
}

/** The rounded square of HyperOS, close enough at any size. */
const SQUIRCLE = '27%';

/** An item of the picture catalogue. `ink` is the colour of symbols without one of their own. */
export function ItemArt({ item, file, ink = '#ffffff' }: { item: PictureItem; file: FileInfo | undefined; ink?: string }) {
  const shape = item.versions.every((v) => v.make === 'shape');
  if (file) return <FileArt file={file} tint={shape ? ink : undefined} />;
  if (item.text) {
    return (
      <svg viewBox="0 0 90 148" fill={ink} textAnchor="middle" fontFamily="MiSans, Roboto, 'Segoe UI', sans-serif" aria-hidden="true" style={{ display: 'block', width: '100%', height: '100%' }}>
        <text x="45" y={item.text[0] === '*' ? 124 : 98} fontSize={item.text[0] === '*' ? 112 : 86}>
          {item.text[0]}
        </text>
        <text x="45" y="140" fontSize="25" opacity="0.6">
          {item.text[1]}
        </text>
      </svg>
    );
  }
  if (!item.color) return <GlyphArt glyph={item.glyph} color={ink} style={{ padding: '10%' }} />;
  return (
    <span style={{ display: 'grid', placeItems: 'center', width: '100%', height: '100%', borderRadius: SQUIRCLE, background: item.color }}>
      <GlyphArt glyph={item.glyph} color="#ffffff" style={{ width: '62%', height: '62%' }} />
    </span>
  );
}

/** An app's icon. Apps without one in the theme keep their own, on the theme's plate when it has one. */
export function AppArt({ app, file, plate }: { app: Pick<KnownApp, 'glyph' | 'color'>; file: FileInfo | undefined; plate?: FileInfo }) {
  if (file) return <FileArt file={file} />;
  const size = plate ? '56%' : '82%';
  return (
    <span style={{ position: 'relative', display: 'grid', placeItems: 'center', width: '100%', height: '100%' }}>
      {plate && <FileArt file={plate} style={{ position: 'absolute', inset: 0 }} />}
      <span style={{ position: 'relative', display: 'grid', placeItems: 'center', width: size, height: size, borderRadius: SQUIRCLE, background: app.color }}>
        <GlyphArt glyph={app.glyph} color={inkFor(app.color)} style={{ width: '58%', height: '58%' }} />
      </span>
    </span>
  );
}
