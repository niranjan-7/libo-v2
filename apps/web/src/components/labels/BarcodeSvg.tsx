import React, { useMemo } from 'react';
import { encodeCode128, code128ModuleCount, QUIET_ZONE_MODULES } from './code128';

interface BarcodeSvgProps {
  value: string;
  /** Rendered height; the width follows the content so bars stay crisp in print. */
  height?: string;
  className?: string;
}

/** A Code 128 barcode as SVG, one unit per module, with quiet zones included. */
export const BarcodeSvg: React.FC<BarcodeSvgProps> = ({ value, height = '12mm', className }) => {
  const encoded = useMemo(() => {
    try {
      return encodeCode128(value);
    } catch {
      return null;
    }
  }, [value]);

  if (!encoded) {
    return (
      <span className="barcode-unsupported" role="img" aria-label={`Barcode ${value} can't be printed`}>
        Can't encode {value}
      </span>
    );
  }

  const bars: React.ReactNode[] = [];
  let x = QUIET_ZONE_MODULES;
  encoded.forEach((width, i) => {
    if (i % 2 === 0) bars.push(<rect key={i} x={x} y={0} width={width} height={1} />);
    x += width;
  });

  return (
    <svg
      className={className}
      viewBox={`0 0 ${code128ModuleCount(encoded)} 1`}
      preserveAspectRatio="none"
      style={{ height, width: '100%', display: 'block' }}
      shapeRendering="crispEdges"
      role="img"
      aria-label={`Barcode ${value}`}
    >
      <rect x={0} y={0} width={code128ModuleCount(encoded)} height={1} fill="#fff" />
      <g fill="#000">{bars}</g>
    </svg>
  );
};
