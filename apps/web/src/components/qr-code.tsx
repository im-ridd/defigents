import { useMemo, type JSX } from 'react';
import { encode } from 'uqr';

/**
 * QR code as an SVG drawn from the module matrix. Always dark on white, also in dark mode:
 * phone cameras read inverted codes poorly.
 */
export function QrCode({ value, label }: Readonly<{ value: string; label: string }>): JSX.Element {
  const { size, path } = useMemo(() => {
    const qr = encode(value, { ecc: 'M', border: 2 });
    const parts: string[] = [];
    qr.data.forEach((row, y) => {
      row.forEach((dark, x) => {
        if (dark) parts.push(`M${String(x)} ${String(y)}h1v1h-1z`);
      });
    });
    return { size: qr.size, path: parts.join('') };
  }, [value]);

  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${String(size)} ${String(size)}`}
      shapeRendering="crispEdges"
      className="h-56 w-56 rounded-lg bg-white"
    >
      <path d={path} fill="black" />
    </svg>
  );
}
