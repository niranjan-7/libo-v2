import React, { useRef, useState } from 'react';
import { FloorPlanResponse } from '@library/contracts';

const MIN_ZOOM = 0.35;
const MAX_ZOOM = 2.5;

/** Pan (drag) and zoom (wheel, buttons, fit, center-on-rack) for the floor plan canvas. */
export function useCanvasNavigation(floorPlan: FloorPlanResponse | null) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [zoomLevel, setZoomLevel] = useState<number>(0.85);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 40, y: 30 });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const dragStartRef = useRef({ x: 0, y: 0, panX: 40, panY: 30 });

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    // Only pan when grabbing the canvas background, not a rack, the HUD or the minimap.
    const target = e.target as HTMLElement;
    if (target.closest('.rack-fixture-card') || target.closest('.floating-map-hud') || target.closest('.minimap-container')) {
      return;
    }
    setIsDragging(true);
    dragStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    setPan({
      x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
      y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y),
    });
  };

  const handleMouseUp = () => setIsDragging(false);

  /** Wheel zoom that keeps the point under the cursor in place. */
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!viewportRef.current || !floorPlan) return;
    const rect = viewportRef.current.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    const nextZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number((zoomLevel - e.deltaY * 0.0012).toFixed(3))));
    if (nextZoom === zoomLevel) return;
    const scaleFactor = nextZoom / zoomLevel;
    setZoomLevel(nextZoom);
    setPan({ x: mouseX - (mouseX - pan.x) * scaleFactor, y: mouseY - (mouseY - pan.y) * scaleFactor });
  };

  /** Fit the whole floor into the viewport. */
  const handleFitToView = () => {
    if (!viewportRef.current || !floorPlan) return;
    const containerWidth = viewportRef.current.clientWidth;
    const containerHeight = viewportRef.current.clientHeight;
    const padding = 48;
    const availableW = Math.max(200, containerWidth - padding * 2);
    const availableH = Math.max(200, containerHeight - padding * 2);
    const fitZoom = Math.min(availableW / floorPlan.canvasWidth, availableH / floorPlan.canvasHeight, 1.2);
    setZoomLevel(Number(fitZoom.toFixed(2)));
    setPan({
      x: (containerWidth - floorPlan.canvasWidth * fitZoom) / 2,
      y: (containerHeight - floorPlan.canvasHeight * fitZoom) / 2,
    });
  };

  const centerOnRack = (rackCode: string) => {
    if (!floorPlan || !viewportRef.current) return;
    const fixture = floorPlan.fixtures.find(
      (f) => f.linkedRackCode && f.linkedRackCode.toUpperCase() === rackCode.toUpperCase(),
    );
    if (!fixture) return;
    const rackCenterX = fixture.x + fixture.width / 2;
    const rackCenterY = fixture.y + fixture.height / 2;
    setPan({
      x: viewportRef.current.clientWidth / 2 - rackCenterX * zoomLevel,
      y: viewportRef.current.clientHeight / 2 - rackCenterY * zoomLevel,
    });
  };

  const handleResetView = () => {
    setZoomLevel(1.0);
    setPan({ x: 40, y: 30 });
  };

  return {
    viewportRef,
    zoomLevel,
    setZoomLevel,
    pan,
    setPan,
    isDragging,
    handleMouseDown,
    handleMouseMove,
    handleMouseUp,
    handleWheel,
    handleFitToView,
    centerOnRack,
    handleResetView,
  };
}
