import { ImageResponse } from 'next/og';

/**
 * App icon drawn at request time (no binary assets in the repository): the brand initial on the
 * app's dark surface, in the chart's emerald. `size` is the side in pixels.
 */
export function brandIcon(size: number): ImageResponse {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#09090b',
        borderRadius: size * 0.22,
      }}
    >
      <div
        style={{
          width: size * 0.62,
          height: size * 0.62,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: size * 0.16,
          background: '#10b981',
          color: '#09090b',
          fontSize: size * 0.42,
          fontWeight: 700,
        }}
      >
        D
      </div>
    </div>,
    { width: size, height: size },
  );
}
