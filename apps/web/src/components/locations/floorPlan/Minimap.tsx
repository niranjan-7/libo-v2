import React from 'react';
import { FloorPlanResponse } from '@library/contracts';
import { MapPin, X } from 'lucide-react';

/** The small overview of the whole floor; click it to jump there. Shows the visible area as a frame. */
export const Minimap: React.FC<{
  floorPlan: FloorPlanResponse;
  selectedRackCode: string;
  viewportRef: React.RefObject<HTMLDivElement>;
  pan: { x: number; y: number };
  zoomLevel: number;
  onPan: (pan: { x: number; y: number }) => void;
  visible: boolean;
  onVisibleChange: (visible: boolean) => void;
}> = ({ floorPlan, selectedRackCode, viewportRef, pan, zoomLevel, onPan, visible, onVisibleChange }) => (
  <>
    {/* 2E. MINI-MAP RADAR OVERVIEW INSET */}
    {visible && (
      <div
        className="minimap-container"
        style={{
          position: 'absolute',
          bottom: '16px',
          right: '18px',
          width: '160px',
          height: '110px',
          zIndex: 20,
        }}
      >
        {/* Minimap Header */}
        <div
          style={{
            padding: '4px 8px',
            background: 'color-mix(in srgb, var(--canvas) 85%, var(--surface))',
            borderBottom: '1px solid var(--border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '10px',
            fontWeight: 750,
            color: 'var(--muted)',
          }}
        >
          <span>RADAR MAP</span>
          <button
            onClick={() => onVisibleChange(false)}
            style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--muted)', padding: 0 }}
            title="Hide Mini-map"
          >
            <X size={11} />
          </button>
        </div>

        {/* Scaled Mini-map Canvas */}
        <div
          onClick={(e) => {
            if (!floorPlan || !viewportRef.current) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const clickX = e.clientX - rect.left;
            const clickY = e.clientY - rect.top;
            const normX = clickX / rect.width;
            const normY = clickY / rect.height;

            const targetCanvasX = normX * floorPlan.canvasWidth;
            const targetCanvasY = normY * floorPlan.canvasHeight;

            const containerW = viewportRef.current.clientWidth;
            const containerH = viewportRef.current.clientHeight;

            onPan({
              x: containerW / 2 - targetCanvasX * zoomLevel,
              y: containerH / 2 - targetCanvasY * zoomLevel,
            });
          }}
          style={{
            position: 'relative',
            width: '100%',
            height: '84px',
            background: 'var(--canvas)',
            cursor: 'crosshair',
          }}
        >
          <svg viewBox={`0 0 ${floorPlan.canvasWidth} ${floorPlan.canvasHeight}`} style={{ width: '100%', height: '100%' }}>
            {floorPlan.fixtures.map((f) => {
              const isSelected = f.linkedRackCode && f.linkedRackCode.toUpperCase() === selectedRackCode.toUpperCase();
              return (
                <rect
                  key={`mini-${f.elementId}`}
                  x={f.x}
                  y={f.y}
                  width={f.width}
                  height={f.height}
                  fill={isSelected ? 'var(--accent)' : f.elementType === 'WALL' ? '#334155' : 'var(--border)'}
                  rx="4"
                />
              );
            })}
          </svg>

          {/* Viewport Frame Indicator on Mini-map */}
          {viewportRef.current && (
            <div
              className="minimap-viewport-rect"
              style={{
                position: 'absolute',
                left: `${Math.max(0, (-pan.x / (floorPlan.canvasWidth * zoomLevel)) * 100)}%`,
                top: `${Math.max(0, (-pan.y / (floorPlan.canvasHeight * zoomLevel)) * 100)}%`,
                width: `${Math.min(100, (viewportRef.current.clientWidth / (floorPlan.canvasWidth * zoomLevel)) * 100)}%`,
                height: `${Math.min(100, (viewportRef.current.clientHeight / (floorPlan.canvasHeight * zoomLevel)) * 100)}%`,
              }}
            />
          )}
        </div>
      </div>
    )}

    {/* Minimap toggle restore pill if hidden */}
    {!visible && (
      <button
        onClick={() => onVisibleChange(true)}
        className="floating-map-hud"
        style={{
          position: 'absolute',
          bottom: '16px',
          right: '18px',
          fontSize: '11px',
          fontWeight: 700,
          cursor: 'pointer',
          color: 'var(--muted)',
        }}
      >
        <MapPin size={12} /> Show Radar
      </button>
    )}
  </>
);
