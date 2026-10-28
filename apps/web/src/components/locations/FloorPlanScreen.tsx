import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../api/client';
import {
  FloorPlanResponse,
  RackDetailResponse,
  LibraryFloorDto,
  CreateFloorRequest,
  FloorCirculationHeatmapResponse,
  RackCirculationHeatmapDto,
} from '@library/contracts';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Chip, StatusBadge } from '../ui/Pill';
import { Dialog } from '../ui/Dialog';
import { FormField, TextInput } from '../ui/Input';
import { LoadingState, EmptyState } from '../ui/StateIndicators';
import { useToast } from '../ui/Toast';
import { FloorPlanEditor } from './FloorPlanEditor';
import {
  MapPin,
  CheckCircle2,
  RefreshCw,
  BookOpen,
  Edit3,
  Plus,
  Layers,
  Eye,
  Flame,
  TrendingUp,
  Sparkles,
  BarChart2,
  Navigation,
  Compass,
  Maximize2,
  Minimize2,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Search,
  Filter,
  X,
  ChevronRight,
  Footprints,
  Info,
  CornerDownRight,
  SlidersHorizontal,
  ChevronDown,
  Copy,
  Check,
} from 'lucide-react';

interface FloorPlanScreenProps {
  initialRackCode?: string;
  onSelectBook?: (bookId: string) => void;
}

export const FloorPlanScreen: React.FC<FloorPlanScreenProps> = ({
  initialRackCode,
  onSelectBook,
}) => {
  const { currentOrg, currentLibrary, currentRole } = useAuth();
  const { showToast } = useToast();
  const isStaff = currentRole && ['OWNER', 'ADMIN'].includes(currentRole);

  // Floor Selection
  const [floors, setFloors] = useState<LibraryFloorDto[]>([]);
  const [selectedFloorId, setSelectedFloorId] = useState<string | null>(null);
  const [loadingFloors, setLoadingFloors] = useState<boolean>(true);

  // Editor vs Viewer Mode
  const [isEditMode, setIsEditMode] = useState<boolean>(false);

  // Add Floor Modal
  const [showAddFloorDialog, setShowAddFloorDialog] = useState<boolean>(false);
  const [newFloorNumber, setNewFloorNumber] = useState<number>(1);
  const [newFloorName, setNewFloorName] = useState<string>('Level 1 - Main Stacks');
  const [newCanvasWidth, setNewCanvasWidth] = useState<number>(1000);
  const [newCanvasHeight, setNewCanvasHeight] = useState<number>(700);
  const [isCreatingFloor, setIsCreatingFloor] = useState<boolean>(false);

  // Viewer Mode Data
  const [floorPlan, setFloorPlan] = useState<FloorPlanResponse | null>(null);
  const [selectedRackCode, setSelectedRackCode] = useState<string>(initialRackCode || 'A');
  const [rackDetails, setRackDetails] = useState<RackDetailResponse | null>(null);
  const [selectedShelfNumber, setSelectedShelfNumber] = useState<number | null>(null);
  const [loadingMap, setLoadingMap] = useState<boolean>(false);
  const [loadingRack, setLoadingRack] = useState<boolean>(false);

  // ==========================================
  // FLUID CANVAS NAVIGATION & PAN/ZOOM ENGINE
  // ==========================================
  const viewportRef = useRef<HTMLDivElement>(null);
  const [zoomLevel, setZoomLevel] = useState<number>(0.85);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 40, y: 30 });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number }>({
    x: 0,
    y: 0,
    panX: 40,
    panY: 30,
  });

  // Layout View Mode (Split View vs Fullscreen Panoramic Canvas)
  const [isPanoramic, setIsPanoramic] = useState<boolean>(false);
  const [isInspectorOpenInPanoramic, setIsInspectorOpenInPanoramic] = useState<boolean>(true);

  // Spatial Search & Thematic Highlighting HUD
  const [mapSearchQuery, setMapSearchQuery] = useState<string>('');
  const [filterGenre, setFilterGenre] = useState<string>('ALL');

  // Wayfinding Turn-by-Turn Path Navigation
  const [showWayfinding, setShowWayfinding] = useState<boolean>(false);

  // Mini-map Radar Inset
  const [showMinimap, setShowMinimap] = useState<boolean>(true);

  // Circulation Heatmap Overlay State
  const [showHeatmap, setShowHeatmap] = useState<boolean>(false);
  const [heatmapTimeRange, setHeatmapTimeRange] = useState<'30d' | '90d' | 'all'>('30d');
  const [heatmapData, setHeatmapData] = useState<FloorCirculationHeatmapResponse | null>(null);
  const [loadingHeatmap, setLoadingHeatmap] = useState<boolean>(false);
  const [hoveredHeatmapRackCode, setHoveredHeatmapRackCode] = useState<string | null>(null);

  // Shelf Copy Search
  const [shelfBookSearch, setShelfBookSearch] = useState<string>('');
  const [copiedBarcode, setCopiedBarcode] = useState<string | null>(null);

  // 1. Fetch Floors List
  const fetchFloors = useCallback(async () => {
    if (!currentOrg || !currentLibrary) return;
    setLoadingFloors(true);
    try {
      const data = await api.floorPlan.getFloors(
        currentOrg.organization.organizationId,
        currentLibrary.libraryId,
      );
      setFloors(data);
      if (data.length > 0 && !selectedFloorId) {
        setSelectedFloorId(data[0].floorId);
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to load floors', 'error');
    } finally {
      setLoadingFloors(false);
    }
  }, [currentOrg, currentLibrary, selectedFloorId, showToast]);

  useEffect(() => {
    fetchFloors();
  }, [fetchFloors]);

  const selectedFloor = floors.find((f) => f.floorId === selectedFloorId) || floors[0] || null;

  // 2. Fetch Published Floor Plan for Selected Floor
  const fetchPublishedFloorPlan = useCallback(async () => {
    if (!currentOrg || !currentLibrary || !selectedFloor) return;
    setLoadingMap(true);
    try {
      const data = await api.floorPlan.getPublishedFloorPlan(
        currentOrg.organization.organizationId,
        currentLibrary.libraryId,
        selectedFloor.floorId,
      );
      setFloorPlan(data);
      // If no rack selected or previously selected rack not in this floor, pick first available fixture
      if (data.fixtures && data.fixtures.length > 0) {
        const firstRack = data.fixtures.find((f) => f.linkedRackCode);
        if (firstRack && firstRack.linkedRackCode) {
          setSelectedRackCode((prev) => prev || firstRack.linkedRackCode!);
        }
      }
    } catch (err: any) {
      // 404 means unpublished draft only or no version yet
      setFloorPlan(null);
    } finally {
      setLoadingMap(false);
    }
  }, [currentOrg, currentLibrary, selectedFloor]);

  // 2b. Fetch Circulation Heatmap Metrics
  const fetchHeatmap = useCallback(async () => {
    if (!currentOrg || !currentLibrary || !selectedFloor) return;
    setLoadingHeatmap(true);
    try {
      const data = await api.floorPlan.getCirculationHeatmap(
        currentOrg.organization.organizationId,
        currentLibrary.libraryId,
        selectedFloor.floorId,
        heatmapTimeRange,
      );
      setHeatmapData(data);
    } catch (err: any) {
      showToast(err.message || 'Failed to load circulation heatmap metrics', 'error');
    } finally {
      setLoadingHeatmap(false);
    }
  }, [currentOrg, currentLibrary, selectedFloor, heatmapTimeRange, showToast]);

  useEffect(() => {
    if (showHeatmap && selectedFloor && !isEditMode) {
      fetchHeatmap();
    }
  }, [showHeatmap, selectedFloor, isEditMode, fetchHeatmap]);

  useEffect(() => {
    if (!isEditMode && selectedFloor) {
      fetchPublishedFloorPlan();
    }
  }, [isEditMode, selectedFloor, fetchPublishedFloorPlan]);

  // If initialRackCode changes externally, select it
  useEffect(() => {
    if (initialRackCode) {
      setSelectedRackCode(initialRackCode);
    }
  }, [initialRackCode]);

  // 3. Fetch Selected Rack Shelves
  useEffect(() => {
    if (!currentOrg || !currentLibrary || !selectedRackCode || isEditMode) return;

    setLoadingRack(true);
    api.floorPlan
      .getRackShelves(
        currentOrg.organization.organizationId,
        currentLibrary.libraryId,
        selectedRackCode,
      )
      .then((data) => {
        setRackDetails(data);
        const shelfWithBooks = data.shelves.find((s) => s.totalCopies > 0);
        setSelectedShelfNumber(shelfWithBooks ? shelfWithBooks.shelfNumber : 1);
      })
      .catch((err: any) => {
        showToast(err.message || `Failed to load rack ${selectedRackCode}`, 'error');
      })
      .finally(() => {
        setLoadingRack(false);
      });
  }, [currentOrg, currentLibrary, selectedRackCode, isEditMode, showToast]);

  // 4. Create New Floor
  const handleCreateFloor = async () => {
    if (!currentOrg || !currentLibrary) return;
    setIsCreatingFloor(true);
    try {
      const payload: CreateFloorRequest = {
        floorNumber: newFloorNumber,
        name: newFloorName,
        canvasWidth: newCanvasWidth,
        canvasHeight: newCanvasHeight,
      };
      const created = await api.floorPlan.createFloor(
        currentOrg.organization.organizationId,
        currentLibrary.libraryId,
        payload,
      );
      showToast(`Floor ${created.floorNumber} created successfully`, 'success');
      setShowAddFloorDialog(false);
      setFloors((prev) => [...prev, created]);
      setSelectedFloorId(created.floorId);
      setIsEditMode(true); // Open studio directly for the new floor
    } catch (err: any) {
      showToast(err.message || 'Failed to create floor', 'error');
    } finally {
      setIsCreatingFloor(false);
    }
  };

  // ==========================================
  // FLUID PAN & ZOOM CONTROLLER LOGIC
  // ==========================================
  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    // Only pan if clicking canvas background or pressing middle mouse / space
    const target = e.target as HTMLElement;
    if (target.closest('.rack-fixture-card') || target.closest('.floating-map-hud') || target.closest('.minimap-container')) {
      return;
    }
    setIsDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setPan({
      x: dragStartRef.current.panX + dx,
      y: dragStartRef.current.panY + dy,
    });
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  // Smooth Wheel Zoom (Centered on Cursor)
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!viewportRef.current || !floorPlan) return;

    const rect = viewportRef.current.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    const zoomDelta = -e.deltaY * 0.0012;
    const nextZoom = Math.min(2.5, Math.max(0.35, Number((zoomLevel + zoomDelta).toFixed(3))));

    if (nextZoom === zoomLevel) return;

    // Adjust pan so the point under cursor remains stable
    const scaleFactor = nextZoom / zoomLevel;
    const newPanX = mouseX - (mouseX - pan.x) * scaleFactor;
    const newPanY = mouseY - (mouseY - pan.y) * scaleFactor;

    setZoomLevel(nextZoom);
    setPan({ x: newPanX, y: newPanY });
  };

  // Fit Entire Floor into View
  const handleFitToView = () => {
    if (!viewportRef.current || !floorPlan) return;
    const containerWidth = viewportRef.current.clientWidth;
    const containerHeight = viewportRef.current.clientHeight;

    const padding = 48;
    const availableW = Math.max(200, containerWidth - padding * 2);
    const availableH = Math.max(200, containerHeight - padding * 2);

    const scaleX = availableW / floorPlan.canvasWidth;
    const scaleY = availableH / floorPlan.canvasHeight;
    const fitZoom = Math.min(scaleX, scaleY, 1.2);

    const centeredX = (containerWidth - floorPlan.canvasWidth * fitZoom) / 2;
    const centeredY = (containerHeight - floorPlan.canvasHeight * fitZoom) / 2;

    setZoomLevel(Number(fitZoom.toFixed(2)));
    setPan({ x: centeredX, y: centeredY });
  };

  // Center on Specific Rack
  const centerOnRack = (rackCode: string) => {
    if (!floorPlan || !viewportRef.current) return;
    const fixture = floorPlan.fixtures.find(
      (f) => f.linkedRackCode && f.linkedRackCode.toUpperCase() === rackCode.toUpperCase(),
    );
    if (!fixture) return;

    const containerWidth = viewportRef.current.clientWidth;
    const containerHeight = viewportRef.current.clientHeight;

    const rackCenterX = fixture.x + fixture.width / 2;
    const rackCenterY = fixture.y + fixture.height / 2;

    const targetPanX = containerWidth / 2 - rackCenterX * zoomLevel;
    const targetPanY = containerHeight / 2 - rackCenterY * zoomLevel;

    setPan({ x: targetPanX, y: targetPanY });
  };

  // Reset View to Standard 1.0x
  const handleResetView = () => {
    setZoomLevel(1.0);
    setPan({ x: 40, y: 30 });
  };

  // Auto-fit when floor finishes loading
  useEffect(() => {
    if (floorPlan && viewportRef.current) {
      handleFitToView();
    }
  }, [floorPlan?.floorId]);

  // When selected rack changes, optionally re-center or open inspector
  const handleSelectRack = (rackCode: string) => {
    setSelectedRackCode(rackCode);
    if (isPanoramic) {
      setIsInspectorOpenInPanoramic(true);
    }
  };

  // ==========================================
  // WAYFINDING PATH COMPUTATION
  // ==========================================
  // Locate Entrance Fixture (Door or fallback)
  const entranceFixture = floorPlan?.fixtures.find(
    (f) => f.elementType === 'DOOR' || (f.label && f.label.toLowerCase().includes('entrance')),
  ) || floorPlan?.fixtures.find((f) => f.elementType === 'DOOR');

  const entranceCoords = entranceFixture
    ? { x: entranceFixture.x + entranceFixture.width / 2, y: entranceFixture.y + entranceFixture.height / 2 }
    : { x: 60, y: floorPlan ? floorPlan.canvasHeight - 60 : 500 };

  // Selected Rack Target
  const selectedRackFixture = floorPlan?.fixtures.find(
    (f) => f.linkedRackCode && f.linkedRackCode.toUpperCase() === selectedRackCode.toUpperCase(),
  );

  const targetCoords = selectedRackFixture
    ? {
        x: selectedRackFixture.x + selectedRackFixture.width / 2,
        y: selectedRackFixture.y + selectedRackFixture.height / 2,
      }
    : null;

  // Generate orthogonal wayfinding path SVG `d`
  const wayfindingSvgPath = React.useMemo(() => {
    if (!targetCoords) return null;
    const sx = entranceCoords.x;
    const sy = entranceCoords.y;
    const tx = targetCoords.x;
    const ty = targetCoords.y;

    // Intermediate aisle waypoints: navigate through central corridor then approach rack
    const midX = sx + (tx - sx) * 0.45;
    return `M ${sx} ${sy} L ${midX} ${sy} L ${midX} ${ty} L ${tx} ${ty}`;
  }, [entranceCoords, targetCoords]);

  // Estimated walking distance (1px ≈ 0.05 meters)
  const estimatedWalkingMeters = React.useMemo(() => {
    if (!targetCoords) return 0;
    const dx = Math.abs(targetCoords.x - entranceCoords.x);
    const dy = Math.abs(targetCoords.y - entranceCoords.y);
    return Math.round((dx + dy) * 0.045);
  }, [entranceCoords, targetCoords]);

  // Genres available across books for quick thematic filtering
  const availableGenres = React.useMemo(() => {
    const genres = new Set<string>();
    heatmapData?.racks.forEach((r) => {
      if (r.topGenre) genres.add(r.topGenre);
    });
    return Array.from(genres);
  }, [heatmapData]);

  const activeShelf = rackDetails?.shelves.find((s) => s.shelfNumber === selectedShelfNumber);

  // Filter shelf books
  const filteredShelfCopies = React.useMemo(() => {
    if (!activeShelf) return [];
    if (!shelfBookSearch.trim()) return activeShelf.copies;
    const q = shelfBookSearch.toLowerCase();
    return activeShelf.copies.filter(
      (c) =>
        c.bookTitle.toLowerCase().includes(q) ||
        (c.authorName && c.authorName.toLowerCase().includes(q)) ||
        c.barcode.toLowerCase().includes(q),
    );
  }, [activeShelf, shelfBookSearch]);

  const handleCopyBarcode = (barcode: string) => {
    navigator.clipboard.writeText(barcode);
    setCopiedBarcode(barcode);
    showToast(`Barcode ${barcode} copied`, 'info');
    setTimeout(() => setCopiedBarcode(null), 1800);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* 1. TOP HEADER & LEVEL SELECTION BAR */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '16px',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
            <span
              style={{
                background: 'var(--accent)',
                color: '#fff',
                fontSize: '11px',
                fontWeight: 800,
                padding: '2px 8px',
                borderRadius: '6px',
                letterSpacing: '0.04em',
              }}
            >
              2D SPATIAL ENGINE
            </span>
            <span style={{ fontSize: '12px', color: 'var(--muted)', fontWeight: 650 }}>
              &bull; Interactive Wayfinding & Fluid Canvas
            </span>
          </div>
          <h1
            style={{
              fontFamily: 'var(--font-heading)',
              fontSize: '28px',
              fontWeight: 800,
              color: 'var(--text)',
              margin: '0 0 4px 0',
              letterSpacing: '-0.025em',
            }}
          >
            Floor Map & Wayfinding
          </h1>
          <p style={{ color: 'var(--muted)', fontSize: '13px', margin: 0 }}>
            Interactive architectural blueprint for <strong>{currentLibrary?.name}</strong>. Pan, zoom, and navigate directly to physical book shelves.
          </p>
        </div>

        {/* Action Controls: Floor Switcher, Studio Toggle, Refresh */}
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          {/* Level Switcher */}
          {floors.length > 0 && (
            <div
              style={{
                display: 'flex',
                gap: '4px',
                background: 'var(--surface)',
                padding: '3px',
                borderRadius: '10px',
                border: '1px solid var(--border)',
              }}
            >
              {floors.map((fl) => {
                const isCurrent = fl.floorId === (selectedFloor?.floorId || '');
                return (
                  <button
                    key={fl.floorId}
                    onClick={() => setSelectedFloorId(fl.floorId)}
                    style={{
                      padding: '5px 12px',
                      borderRadius: '8px',
                      border: 'none',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      background: isCurrent ? 'var(--accent)' : 'transparent',
                      color: isCurrent ? '#fff' : 'var(--text)',
                      transition: 'all 0.16s ease',
                      boxShadow: isCurrent ? '0 2px 8px color-mix(in srgb, var(--accent) 35%, transparent)' : 'none',
                    }}
                  >
                    Level {fl.floorNumber}: {fl.name.split('-')[0].trim()}
                  </button>
                );
              })}
            </div>
          )}

          {/* Add Floor (Staff Only) */}
          {isStaff && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setNewFloorNumber(floors.length + 1);
                setNewFloorName(`Level ${floors.length + 1} - Stacks`);
                setShowAddFloorDialog(true);
              }}
              iconLeft={<Plus size={14} />}
            >
              Add Level
            </Button>
          )}

          {/* Staff Studio Toggle */}
          {isStaff && selectedFloor && (
            <Button
              variant={isEditMode ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => setIsEditMode(!isEditMode)}
              iconLeft={isEditMode ? <Eye size={14} /> : <Edit3 size={14} />}
            >
              {isEditMode ? 'Exit Studio' : 'Edit Floor Plan'}
            </Button>
          )}

          {/* Panoramic View Switcher */}
          {!isEditMode && selectedFloor && (
            <button
              onClick={() => setIsPanoramic(!isPanoramic)}
              className="btn sm secondary"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '12px',
                fontWeight: 650,
                padding: '6px 12px',
                borderRadius: '8px',
              }}
              title={isPanoramic ? 'Switch to Split View' : 'Expand to Full Panoramic View'}
            >
              {isPanoramic ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              <span>{isPanoramic ? 'Split View' : 'Panoramic View'}</span>
            </button>
          )}

          {!isEditMode && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                fetchPublishedFloorPlan();
                if (showHeatmap) fetchHeatmap();
              }}
              disabled={loadingMap || loadingHeatmap}
              iconLeft={<RefreshCw size={14} className={loadingMap || loadingHeatmap ? 'spin' : ''} />}
            >
              Refresh
            </Button>
          )}
        </div>
      </div>

      {/* Mode 1: Floor Plan Studio (Editor Mode for Staff) */}
      {isEditMode && selectedFloor ? (
        <FloorPlanEditor
          orgId={currentOrg!.organization.organizationId}
          libraryId={currentLibrary!.libraryId}
          floor={selectedFloor}
          onFloorUpdated={() => {
            fetchFloors();
            fetchPublishedFloorPlan();
          }}
          onClose={() => setIsEditMode(false)}
        />
      ) : loadingFloors ? (
        <div style={{ padding: '80px', display: 'flex', justifyContent: 'center' }}>
          <LoadingState message="Loading floors and spatial plans..." />
        </div>
      ) : floors.length === 0 ? (
        <EmptyState
          title="No Floor Levels Defined"
          description={
            isStaff
              ? 'No floors have been created for this library yet. Click below to create Level 1.'
              : 'No floor layouts have been configured for this library branch yet.'
          }
          action={
            isStaff
              ? {
                  label: '+ Create Level 1 Floor',
                  onClick: () => setShowAddFloorDialog(true),
                }
              : undefined
          }
        />
      ) : loadingMap ? (
        <div style={{ padding: '80px', display: 'flex', justifyContent: 'center' }}>
          <LoadingState message="Rendering published spatial floor map..." />
        </div>
      ) : !floorPlan || !floorPlan.fixtures || floorPlan.fixtures.length === 0 ? (
        <EmptyState
          title={`No Published Layout for ${selectedFloor?.name || 'This Level'}`}
          description={
            isStaff
              ? 'This floor has draft elements or no published version yet. Enter Floor Plan Studio to design and publish the layout.'
              : 'The spatial layout for this floor level is currently undergoing maintenance and has not been published.'
          }
          action={
            isStaff
              ? {
                  label: 'Open Floor Plan Studio',
                  onClick: () => setIsEditMode(true),
                }
              : {
                  label: 'Refresh Map',
                  onClick: fetchPublishedFloorPlan,
                }
          }
        />
      ) : (
        /* Mode 2: Published Fluid Reader & Staff Viewer Mode */
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: isPanoramic ? '1fr' : '1.35fr 1fr',
            gap: '20px',
            alignItems: 'start',
            transition: 'grid-template-columns 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
            position: 'relative',
          }}
        >
          {/* LEFT: Spatial Floor Plan Canvas Viewport */}
          <Card
            style={{
              padding: '0',
              overflow: 'hidden',
              display: 'flex',
              flexDirection: 'column',
              position: 'relative',
              borderRadius: 'var(--radius)',
              border: '1px solid var(--border)',
              background: 'var(--surface)',
            }}
          >
            {/* 2A. FLOATING MAP TOP TOOLBAR (HUD) */}
            <div
              style={{
                padding: '14px 18px',
                borderBottom: '1px solid var(--border)',
                background: 'color-mix(in srgb, var(--surface) 95%, var(--canvas))',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '12px',
                zIndex: 10,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '8px',
                    background: 'var(--accent-soft)',
                    color: 'var(--accent)',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <Compass size={17} />
                </div>
                <div>
                  <strong style={{ fontSize: '14px', color: 'var(--text)', display: 'block' }}>
                    {floorPlan.floorName} &bull; Interactive Blueprint
                  </strong>
                  <span style={{ fontSize: '11px', color: 'var(--muted)' }}>
                    Drag to pan freely &bull; Scroll to zoom &bull; Click any rack to inspect
                  </span>
                </div>
              </div>

              {/* Wayfinding & Heatmap Mode Toggles */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                {/* Wayfinding Walking Route Toggle */}
                <button
                  onClick={() => setShowWayfinding((prev) => !prev)}
                  className={`btn sm ${showWayfinding ? 'primary' : 'secondary'}`}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '11px',
                    fontWeight: 700,
                    padding: '6px 11px',
                    borderRadius: '8px',
                  }}
                  title="Show Turn-by-Turn Path from Entrance to Active Rack"
                >
                  <Footprints size={14} />
                  <span>{showWayfinding ? 'Path: Active' : 'Wayfinding Path'}</span>
                </button>

                {/* Circulation Heatmap Toggle */}
                <button
                  onClick={() => setShowHeatmap((prev) => !prev)}
                  className={`heatmap-toggle-btn ${showHeatmap ? 'active' : ''}`}
                  style={{ fontSize: '11px', padding: '6px 12px' }}
                  title="Toggle Circulation Heatmap Overlay"
                >
                  <Flame size={13} className="flame-icon" />
                  <span>{showHeatmap ? 'Heatmap: ON' : 'Heatmap'}</span>
                </button>

                {/* Heatmap Time Filters (when active) */}
                {showHeatmap && (
                  <div
                    style={{
                      display: 'flex',
                      gap: '2px',
                      background: 'var(--canvas)',
                      padding: '2px',
                      borderRadius: '999px',
                      border: '1px solid var(--border)',
                    }}
                  >
                    {(['30d', '90d', 'all'] as const).map((t) => (
                      <button
                        key={t}
                        onClick={() => setHeatmapTimeRange(t)}
                        className={`heatmap-time-btn ${heatmapTimeRange === t ? 'active' : ''}`}
                        style={{ fontSize: '10px', padding: '3px 8px' }}
                      >
                        {t === 'all' ? 'All' : t.toUpperCase()}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* 2B. SPATIAL SEARCH & GENRE FILTER HUD */}
            <div
              style={{
                padding: '10px 18px',
                borderBottom: '1px solid var(--border)',
                background: 'var(--canvas)',
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                flexWrap: 'wrap',
              }}
            >
              {/* Search input */}
              <div style={{ position: 'relative', flex: '1 1 200px', minWidth: '180px' }}>
                <Search
                  size={14}
                  style={{
                    position: 'absolute',
                    left: '10px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: 'var(--muted)',
                  }}
                />
                <input
                  type="text"
                  placeholder="Locate rack, title, or genre on map (e.g. Science, Rack A)..."
                  value={mapSearchQuery}
                  onChange={(e) => setMapSearchQuery(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '6px 10px 6px 30px',
                    borderRadius: '8px',
                    border: '1px solid var(--border)',
                    background: 'var(--surface)',
                    color: 'var(--text)',
                    fontSize: '12px',
                    outline: 'none',
                  }}
                />
                {mapSearchQuery && (
                  <button
                    onClick={() => setMapSearchQuery('')}
                    style={{
                      position: 'absolute',
                      right: '8px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--muted)',
                      cursor: 'pointer',
                    }}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              {/* Genre Filter Pills */}
              <div style={{ display: 'flex', gap: '5px', alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  onClick={() => setFilterGenre('ALL')}
                  style={{
                    padding: '3px 9px',
                    borderRadius: '999px',
                    fontSize: '11px',
                    fontWeight: 650,
                    border: '1px solid',
                    borderColor: filterGenre === 'ALL' ? 'var(--accent)' : 'var(--border)',
                    background: filterGenre === 'ALL' ? 'var(--accent-soft)' : 'var(--surface)',
                    color: filterGenre === 'ALL' ? 'var(--accent)' : 'var(--text)',
                    cursor: 'pointer',
                  }}
                >
                  All Fixtures
                </button>
                {availableGenres.slice(0, 4).map((g) => {
                  const isSel = filterGenre.toLowerCase() === g.toLowerCase();
                  return (
                    <button
                      key={g}
                      onClick={() => setFilterGenre(isSel ? 'ALL' : g)}
                      style={{
                        padding: '3px 9px',
                        borderRadius: '999px',
                        fontSize: '11px',
                        fontWeight: 650,
                        border: '1px solid',
                        borderColor: isSel ? 'var(--accent)' : 'var(--border)',
                        background: isSel ? 'var(--accent-soft)' : 'var(--surface)',
                        color: isSel ? 'var(--accent)' : 'var(--text)',
                        cursor: 'pointer',
                      }}
                    >
                      {g}
                    </button>
                  );
                })}
              </div>

              {/* Wayfinding Info Pill */}
              {showWayfinding && targetCoords && (
                <div
                  style={{
                    marginLeft: 'auto',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    background: 'color-mix(in srgb, var(--accent) 12%, var(--surface))',
                    border: '1px solid color-mix(in srgb, var(--accent) 30%, transparent)',
                    borderRadius: '8px',
                    padding: '4px 10px',
                    fontSize: '11px',
                    color: 'var(--accent)',
                    fontWeight: 700,
                  }}
                >
                  <Navigation size={12} />
                  <span>Entrance &rarr; Rack {selectedRackCode} (~{estimatedWalkingMeters}m walk)</span>
                </div>
              )}
            </div>

            {/* 2C. FLUID INFINITE CANVAS VIEWPORT */}
            <div
              ref={viewportRef}
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseUp}
              onWheel={handleWheel}
              className="blueprint-canvas-bg"
              style={{
                position: 'relative',
                height: isPanoramic ? '620px' : '520px',
                overflow: 'hidden',
                cursor: isDragging ? 'grabbing' : 'grab',
                userSelect: 'none',
                backgroundPosition: `${pan.x}px ${pan.y}px`,
                backgroundSize: `${24 * zoomLevel}px ${24 * zoomLevel}px`,
              }}
            >
              {/* Scaled & Panned Spatial Canvas Container */}
              <div
                style={{
                  position: 'absolute',
                  left: `${pan.x}px`,
                  top: `${pan.y}px`,
                  width: `${floorPlan.canvasWidth}px`,
                  height: `${floorPlan.canvasHeight}px`,
                  transform: `scale(${zoomLevel})`,
                  transformOrigin: 'top left',
                  background: 'var(--surface)',
                  borderRadius: '16px',
                  border: '1.5px solid var(--border)',
                  boxShadow: '0 16px 48px rgba(0, 0, 0, 0.16)',
                  transition: isDragging ? 'none' : 'transform 0.1s ease-out',
                }}
              >
                {/* SVG WAYFINDING & AMBIENT HEATMAP OVERLAY LAYER */}
                <svg
                  style={{
                    position: 'absolute',
                    inset: 0,
                    width: `${floorPlan.canvasWidth}px`,
                    height: `${floorPlan.canvasHeight}px`,
                    pointerEvents: 'none',
                    zIndex: 2,
                  }}
                >
                  <defs>
                    <filter id="heatGlowBlur" x="-50%" y="-50%" width="200%" height="200%">
                      <feGaussianBlur stdDeviation="28" />
                    </filter>
                    <radialGradient id="grad-hot" cx="50%" cy="50%" r="50%">
                      <stop offset="0%" stopColor="#ef4444" stopOpacity="0.75" />
                      <stop offset="45%" stopColor="#f97316" stopOpacity="0.45" />
                      <stop offset="100%" stopColor="#f97316" stopOpacity="0" />
                    </radialGradient>
                    <radialGradient id="grad-warm" cx="50%" cy="50%" r="50%">
                      <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.6" />
                      <stop offset="50%" stopColor="#10b981" stopOpacity="0.25" />
                      <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
                    </radialGradient>
                    <radialGradient id="grad-cool" cx="50%" cy="50%" r="50%">
                      <stop offset="0%" stopColor="#10b981" stopOpacity="0.45" />
                      <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
                    </radialGradient>
                    {/* Wayfinding Gradient */}
                    <linearGradient id="wayfindingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="#10b981" />
                      <stop offset="100%" stopColor="var(--accent)" />
                    </linearGradient>
                  </defs>

                  {/* SVG Heatmap Radial Auras */}
                  {showHeatmap &&
                    floorPlan.fixtures.map((fixture) => {
                      const rackCode = fixture.linkedRackCode || '';
                      if (!rackCode) return null;
                      const metric = heatmapData?.racks.find(
                        (r) => r.rackCode.toUpperCase() === rackCode.toUpperCase(),
                      );
                      const heatScore = metric?.heatScore || 0;
                      const cx = fixture.x + fixture.width / 2;
                      const cy = fixture.y + fixture.height / 2;
                      const r = Math.max(fixture.width, fixture.height) * 1.35;
                      const gradId =
                        heatScore >= 0.5 ? 'url(#grad-hot)' : heatScore >= 0.2 ? 'url(#grad-warm)' : 'url(#grad-cool)';
                      const opacity = 0.22 + heatScore * 0.58;

                      return (
                        <circle
                          key={`aura-${fixture.elementId}`}
                          cx={cx}
                          cy={cy}
                          r={r}
                          fill={gradId}
                          opacity={opacity}
                          filter="url(#heatGlowBlur)"
                        />
                      );
                    })}

                  {/* Wayfinding Animated Walking Path */}
                  {showWayfinding && wayfindingSvgPath && (
                    <g>
                      {/* Soft ambient under-glow for path */}
                      <path
                        d={wayfindingSvgPath}
                        fill="none"
                        stroke="var(--accent)"
                        strokeWidth="8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        opacity="0.25"
                      />
                      {/* Active animated dashed walking line */}
                      <path
                        d={wayfindingSvgPath}
                        fill="none"
                        stroke="url(#wayfindingGrad)"
                        strokeWidth="4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeDasharray="8 6"
                        style={{ animation: 'dashFlow 1.2s linear infinite' }}
                      />
                      {/* Entrance Starting Marker */}
                      <circle
                        cx={entranceCoords.x}
                        cy={entranceCoords.y}
                        r="8"
                        fill="#10b981"
                        stroke="#fff"
                        strokeWidth="2.5"
                      />
                      <circle
                        cx={entranceCoords.x}
                        cy={entranceCoords.y}
                        r="14"
                        fill="none"
                        stroke="#10b981"
                        strokeWidth="2"
                        opacity="0.6"
                      />
                      {/* Target Destination Marker */}
                      {targetCoords && (
                        <circle
                          cx={targetCoords.x}
                          cy={targetCoords.y}
                          r="7"
                          fill="var(--accent)"
                          stroke="#fff"
                          strokeWidth="2.5"
                        />
                      )}
                    </g>
                  )}
                </svg>

                {/* FIXTURES RENDERING (WALLS, DOORS, DESKS, RACKS) */}
                {floorPlan.fixtures.map((fixture) => {
                  const rackCode = fixture.linkedRackCode || '';
                  const isRack = fixture.elementType === 'RACK' || (!fixture.elementType && rackCode);
                  const isSelected = isRack && rackCode && selectedRackCode.toUpperCase() === rackCode.toUpperCase();
                  const availCopies = fixture.availableCopiesCount || 0;
                  const hasCopies = availCopies > 0;

                  // Search match filter
                  const q = mapSearchQuery.toLowerCase().trim();
                  const matchesSearch =
                    !q ||
                    rackCode.toLowerCase().includes(q) ||
                    (fixture.label && fixture.label.toLowerCase().includes(q));

                  // Render Non-Rack Elements (Wall, Door, Desk)
                  if (!isRack) {
                    const isWall = fixture.elementType === 'WALL';
                    const isDoor = fixture.elementType === 'DOOR';
                    return (
                      <div
                        key={fixture.elementId}
                        style={{
                          position: 'absolute',
                          left: `${fixture.x}px`,
                          top: `${fixture.y}px`,
                          width: `${fixture.width}px`,
                          height: `${fixture.height}px`,
                          transform: `rotate(${fixture.rotation}deg)`,
                          transformOrigin: 'center center',
                          background: isWall
                            ? '#2b3648'
                            : isDoor
                            ? 'color-mix(in srgb, #10b981 18%, var(--surface))'
                            : 'color-mix(in srgb, #f59e0b 16%, var(--surface))',
                          border: isWall
                            ? '1px solid #1e2633'
                            : isDoor
                            ? '1.5px dashed #10b981'
                            : '1.5px solid #f59e0b',
                          borderRadius: isDoor ? '0 8px 0 0' : '4px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '11px',
                          fontWeight: 700,
                          color: isWall ? '#cbd5e1' : 'var(--text)',
                          userSelect: 'none',
                          zIndex: 3,
                          boxShadow: isWall ? '0 2px 6px rgba(0,0,0,0.15)' : 'none',
                        }}
                      >
                        {isDoor && <DoorIcon size={12} style={{ marginRight: '4px', color: '#10b981' }} />}
                        {fixture.label || (isDoor ? 'Entrance' : fixture.elementType)}
                      </div>
                    );
                  }

                  // Heatmap Metrics for this Rack
                  const heatMetric = heatmapData?.racks.find(
                    (r) => r.rackCode.toUpperCase() === rackCode.toUpperCase(),
                  );
                  const heatScore = heatMetric?.heatScore || 0;
                  const isPeak =
                    heatmapData?.peakRackCode &&
                    rackCode &&
                    heatmapData.peakRackCode.toUpperCase() === rackCode.toUpperCase() &&
                    heatmapData.peakLoanCount > 0;
                  const loansCount = heatMetric?.totalLoans || 0;

                  // Genre match filter
                  const matchesGenre =
                    filterGenre === 'ALL' ||
                    (heatMetric?.topGenre && heatMetric.topGenre.toLowerCase() === filterGenre.toLowerCase());

                  const isDimmed = (q && !matchesSearch) || (!matchesGenre && filterGenre !== 'ALL');

                  // Render Interactive 3D Tactile Rack Fixture
                  return (
                    <div
                      key={fixture.elementId}
                      style={{
                        position: 'absolute',
                        left: `${fixture.x}px`,
                        top: `${fixture.y}px`,
                        width: `${fixture.width}px`,
                        height: `${fixture.height}px`,
                        transform: `rotate(${fixture.rotation}deg)`,
                        transformOrigin: 'center center',
                        zIndex: isSelected ? 15 : isPeak ? 12 : 5,
                        opacity: isDimmed ? 0.32 : 1,
                        transition: 'opacity 0.2s ease',
                      }}
                    >
                      {/* Active Sonar Radar Ripple Behind Selected Rack */}
                      {isSelected && (
                        <div
                          style={{
                            position: 'absolute',
                            inset: '-6px',
                            borderRadius: '12px',
                            animation: 'beaconRadar 2.2s infinite ease-out',
                            pointerEvents: 'none',
                          }}
                        />
                      )}

                      <button
                        onClick={() => handleSelectRack(rackCode)}
                        onMouseEnter={() => {
                          if (rackCode) setHoveredHeatmapRackCode(rackCode);
                        }}
                        onMouseLeave={() => {
                          setHoveredHeatmapRackCode(null);
                        }}
                        className="rack-fixture-card"
                        style={{
                          width: '100%',
                          height: '100%',
                          background: showHeatmap
                            ? isPeak
                              ? 'color-mix(in srgb, #ef4444 26%, var(--surface))'
                              : heatScore >= 0.7
                              ? 'color-mix(in srgb, #ef4444 20%, var(--surface))'
                              : heatScore >= 0.35
                              ? 'color-mix(in srgb, #f97316 18%, var(--surface))'
                              : heatScore >= 0.1
                              ? 'color-mix(in srgb, #f59e0b 14%, var(--surface))'
                              : 'color-mix(in srgb, #10b981 12%, var(--surface))'
                            : isSelected
                            ? 'color-mix(in srgb, var(--accent) 16%, var(--surface))'
                            : 'var(--surface)',
                          border: showHeatmap
                            ? isPeak
                              ? '2.5px solid #ef4444'
                              : isSelected
                              ? '2.5px solid var(--accent)'
                              : heatScore >= 0.7
                              ? '2px solid #ef4444'
                              : heatScore >= 0.35
                              ? '2px solid #f97316'
                              : heatScore >= 0.1
                              ? '1.5px solid #f59e0b'
                              : '1px solid var(--border)'
                            : isSelected
                            ? '2px solid var(--accent)'
                            : matchesSearch && q
                            ? '2px solid #10b981'
                            : '1px solid var(--border)',
                          boxShadow: showHeatmap && isPeak
                            ? '0 0 16px rgba(239, 68, 68, 0.45)'
                            : isSelected
                            ? '0 8px 24px color-mix(in srgb, var(--accent) 25%, transparent)'
                            : '0 2px 6px rgba(0, 0, 0, 0.05)',
                          animation: showHeatmap && isPeak ? 'pulseHeat 2.2s infinite' : 'none',
                        }}
                      >
                        {/* Rack Header: Code + Status Check/Hot */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ fontSize: '10px', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 800 }}>
                            #{rackCode}
                          </span>
                          {showHeatmap && isPeak ? (
                            <span
                              title="Peak Circulation Hotspot"
                              style={{
                                background: '#ef4444',
                                color: '#fff',
                                borderRadius: '999px',
                                padding: '1px 5px',
                                fontSize: '9px',
                                fontWeight: 800,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '2px',
                              }}
                            >
                              <Flame size={10} /> HOT
                            </span>
                          ) : isSelected ? (
                            <CheckCircle2 size={13} style={{ color: 'var(--accent)' }} />
                          ) : null}
                        </div>

                        {/* Rack Title */}
                        <strong
                          style={{
                            fontSize: '13px',
                            fontWeight: 750,
                            color: 'var(--text)',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {fixture.label || `Rack ${rackCode}`}
                        </strong>

                        {/* Shelf Divider Visual Accent */}
                        <div
                          style={{
                            display: 'flex',
                            gap: '2px',
                            margin: '3px 0',
                            height: '3px',
                            borderRadius: '99px',
                            overflow: 'hidden',
                            background: 'var(--canvas)',
                          }}
                        >
                          <div style={{ flex: 1, background: isSelected ? 'var(--accent)' : 'var(--border)' }} />
                          <div style={{ flex: 1, background: isSelected ? 'var(--accent)' : 'var(--border)' }} />
                          <div style={{ flex: 1, background: isSelected ? 'var(--accent)' : 'var(--border)' }} />
                        </div>

                        {/* Rack Footer Stats */}
                        {showHeatmap ? (
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
                              <Flame size={11} color={heatScore >= 0.5 ? '#ef4444' : heatScore >= 0.2 ? '#f97316' : '#10b981'} />
                              <span
                                style={{
                                  fontSize: '10px',
                                  fontWeight: 750,
                                  color: heatScore >= 0.5 ? '#ef4444' : heatScore >= 0.2 ? '#f97316' : 'var(--text)',
                                }}
                              >
                                {loansCount} {loansCount === 1 ? 'loan' : 'loans'}
                              </span>
                            </div>
                            {heatMetric?.topGenre && (
                              <span
                                style={{
                                  fontSize: '9px',
                                  color: 'var(--muted)',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  maxWidth: '65px',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {heatMetric.topGenre}
                              </span>
                            )}
                          </div>
                        ) : (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <span
                              style={{
                                width: '6px',
                                height: '6px',
                                borderRadius: '50%',
                                background: hasCopies ? '#10b981' : 'var(--muted)',
                              }}
                            />
                            <span style={{ fontSize: '10px', fontWeight: 650, color: hasCopies ? '#10b981' : 'var(--muted)' }}>
                              {availCopies} {availCopies === 1 ? 'copy' : 'copies'}
                            </span>
                          </div>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* 2D. FLOATING GLASSMORPHIC MAP CONTROLS PILL */}
              <div
                className="floating-map-hud"
                style={{
                  position: 'absolute',
                  bottom: '16px',
                  left: '18px',
                }}
              >
                <button
                  onClick={() => setZoomLevel((z) => Math.max(0.35, Number((z - 0.15).toFixed(2))))}
                  className="icon-btn"
                  style={{ width: '28px', height: '28px' }}
                  title="Zoom Out"
                >
                  <ZoomOut size={14} />
                </button>

                <button
                  onClick={handleResetView}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    fontSize: '11px',
                    fontWeight: 750,
                    color: 'var(--text)',
                    padding: '2px 6px',
                    cursor: 'pointer',
                  }}
                  title="Click to reset zoom to 100%"
                >
                  {Math.round(zoomLevel * 100)}%
                </button>

                <button
                  onClick={() => setZoomLevel((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))}
                  className="icon-btn"
                  style={{ width: '28px', height: '28px' }}
                  title="Zoom In"
                >
                  <ZoomIn size={14} />
                </button>

                <div style={{ width: '1px', height: '16px', background: 'var(--border)', margin: '0 2px' }} />

                <button
                  onClick={handleFitToView}
                  className="btn sm"
                  style={{
                    padding: '4px 8px',
                    fontSize: '11px',
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--accent)',
                  }}
                  title="Fit Entire Floor Plan to Viewport"
                >
                  <Maximize2 size={12} /> Fit
                </button>

                <button
                  onClick={() => centerOnRack(selectedRackCode)}
                  className="btn sm"
                  style={{
                    padding: '4px 8px',
                    fontSize: '11px',
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--text)',
                  }}
                  title="Center View on Selected Rack"
                >
                  <MapPin size={12} /> Target
                </button>
              </div>

              {/* 2E. MINI-MAP RADAR OVERVIEW INSET */}
              {showMinimap && (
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
                      onClick={() => setShowMinimap(false)}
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

                      setPan({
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
              {!showMinimap && (
                <button
                  onClick={() => setShowMinimap(true)}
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
            </div>

            {/* 2E. BOTTOM QUICK RACK CAROUSEL */}
            <div
              style={{
                padding: '12px 18px',
                borderTop: '1px solid var(--border)',
                background: 'var(--surface)',
                display: 'flex',
                alignItems: 'center',
                gap: '12px',
                overflowX: 'auto',
              }}
            >
              <span style={{ fontSize: '11px', fontWeight: 800, color: 'var(--muted)', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                Quick Racks:
              </span>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'nowrap' }}>
                {floorPlan.fixtures
                  .filter((f) => f.linkedRackCode)
                  .map((f) => {
                    const code = f.linkedRackCode!;
                    const isSelected = selectedRackCode.toUpperCase() === code.toUpperCase();
                    return (
                      <button
                        key={f.elementId}
                        onClick={() => {
                          handleSelectRack(code);
                          centerOnRack(code);
                        }}
                        style={{
                          padding: '4px 10px',
                          borderRadius: '8px',
                          border: isSelected ? '1.5px solid var(--accent)' : '1px solid var(--border)',
                          background: isSelected ? 'var(--accent-soft)' : 'var(--canvas)',
                          color: isSelected ? 'var(--accent)' : 'var(--text)',
                          fontSize: '11px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                          transition: 'all 0.14s ease',
                        }}
                      >
                        Rack #{code}
                      </button>
                    );
                  })}
              </div>
            </div>
          </Card>

          {/* RIGHT: Rack & Shelf Contents Inspector (in Split View or Slide-in Drawer) */}
          {(!isPanoramic || isInspectorOpenInPanoramic) && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '16px',
                ...(isPanoramic
                  ? {
                      position: 'absolute',
                      right: '24px',
                      top: '16px',
                      bottom: '24px',
                      width: '420px',
                      maxWidth: '90vw',
                      zIndex: 30,
                      boxShadow: '-8px 12px 40px rgba(0, 0, 0, 0.22)',
                      borderRadius: '16px',
                      overflow: 'hidden',
                      animation: 'enterFadeSlide 0.25s ease-out',
                    }
                  : {}),
              }}
            >
              <Card style={{ padding: '22px', height: isPanoramic ? '100%' : 'auto', overflowY: 'auto' }}>
                {/* Header & Drawer Controls */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '16px' }}>
                  <div>
                    <span style={{ fontSize: '11px', color: 'var(--muted)', textTransform: 'uppercase', fontWeight: 800, letterSpacing: '0.04em' }}>
                      Physical Location Record
                    </span>
                    <h2
                      style={{
                        fontFamily: 'var(--font-heading)',
                        fontSize: '22px',
                        fontWeight: 800,
                        margin: '2px 0 0 0',
                        color: 'var(--text)',
                      }}
                    >
                      {rackDetails ? `${rackDetails.rackName}` : `Rack ${selectedRackCode}`}
                    </h2>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Chip active>Rack #{selectedRackCode}</Chip>
                    {isPanoramic && (
                      <button
                        onClick={() => setIsInspectorOpenInPanoramic(false)}
                        className="icon-btn"
                        style={{ width: '28px', height: '28px' }}
                        title="Close Inspector Drawer"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                </div>

                {loadingRack ? (
                  <div style={{ padding: '40px', display: 'flex', justifyContent: 'center' }}>
                    <LoadingState message={`Inspecting Rack ${selectedRackCode}...`} />
                  </div>
                ) : !rackDetails ? (
                  <p style={{ color: 'var(--muted)' }}>Select a rack on the map to inspect its shelf contents.</p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
                    {/* Shelves List Tabs */}
                    <div>
                      <label style={{ fontSize: '11px', fontWeight: 800, color: 'var(--muted)', textTransform: 'uppercase', display: 'block', marginBottom: '8px' }}>
                        SELECT SHELF LEVEL (1 - {rackDetails.shelves.length}):
                      </label>
                      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(6, rackDetails.shelves.length || 1)}, 1fr)`, gap: '6px' }}>
                        {rackDetails.shelves.map((shelf) => {
                          const isCurrent = shelf.shelfNumber === selectedShelfNumber;
                          const hasBooks = shelf.totalCopies > 0;

                          return (
                            <button
                              key={shelf.shelfLocationId}
                              onClick={() => setSelectedShelfNumber(shelf.shelfNumber)}
                              style={{
                                padding: '8px 4px',
                                borderRadius: '8px',
                                border: isCurrent ? '2px solid var(--accent)' : '1px solid var(--border)',
                                background: isCurrent
                                  ? 'var(--accent)'
                                  : hasBooks
                                  ? 'var(--surface)'
                                  : 'var(--canvas)',
                                color: isCurrent ? '#fff' : hasBooks ? 'var(--text)' : 'var(--muted)',
                                cursor: 'pointer',
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                gap: '2px',
                                transition: 'all 0.15s ease',
                              }}
                            >
                              <span style={{ fontSize: '13px', fontWeight: 800 }}>S{shelf.shelfNumber}</span>
                              <span style={{ fontSize: '10px', opacity: 0.9 }}>
                                {shelf.totalCopies} bks
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Active Shelf Contents */}
                    {activeShelf && (
                      <div
                        style={{
                          padding: '16px',
                          background: 'var(--canvas)',
                          borderRadius: '12px',
                          border: '1px solid var(--border)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '12px',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <div>
                            <strong style={{ fontSize: '15px', color: 'var(--text)' }}>
                              Shelf {activeShelf.shelfNumber} ({activeShelf.shelfCode})
                            </strong>
                            <span style={{ display: 'block', fontSize: '12px', color: 'var(--muted)' }}>
                              {activeShelf.uniqueTitlesCount} unique titles &bull; {activeShelf.totalCopies} physical copies
                            </span>
                          </div>
                          <StatusBadge
                            status={activeShelf.availableCopies > 0 ? 'AVAILABLE' : 'LOANED'}
                          />
                        </div>

                        {/* Search Copies on Shelf */}
                        {activeShelf.copies.length > 3 && (
                          <div style={{ position: 'relative' }}>
                            <Search size={13} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: 'var(--muted)' }} />
                            <input
                              type="text"
                              placeholder="Filter books on this shelf..."
                              value={shelfBookSearch}
                              onChange={(e) => setShelfBookSearch(e.target.value)}
                              style={{
                                width: '100%',
                                padding: '6px 10px 6px 28px',
                                borderRadius: '6px',
                                border: '1px solid var(--border)',
                                background: 'var(--surface)',
                                color: 'var(--text)',
                                fontSize: '12px',
                                outline: 'none',
                              }}
                            />
                          </div>
                        )}

                        {filteredShelfCopies.length === 0 ? (
                          <div style={{ padding: '24px 0', textAlign: 'center', color: 'var(--muted)', fontSize: '13px' }}>
                            {shelfBookSearch ? 'No books matched your search on this shelf.' : `No books are currently placed on Shelf ${activeShelf.shelfNumber}.`}
                          </div>
                        ) : (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '360px', overflowY: 'auto' }}>
                            {filteredShelfCopies.map((copy) => (
                              <div
                                key={copy.copyId}
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  padding: '10px 12px',
                                  background: 'var(--surface)',
                                  border: '1px solid var(--border)',
                                  borderRadius: '10px',
                                  transition: 'border-color 0.16s ease',
                                }}
                              >
                                <div style={{ flex: 1, minWidth: 0, marginRight: '10px' }}>
                                  <strong
                                    style={{
                                      display: 'block',
                                      fontSize: '13px',
                                      color: 'var(--text)',
                                      fontFamily: 'var(--font-heading)',
                                      whiteSpace: 'nowrap',
                                      overflow: 'hidden',
                                      textOverflow: 'ellipsis',
                                    }}
                                  >
                                    {copy.bookTitle}
                                  </strong>
                                  <span style={{ fontSize: '11px', color: 'var(--muted)' }}>
                                    by {copy.authorName || 'Author'} &bull; {copy.format}
                                  </span>
                                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '4px' }}>
                                    <button
                                      onClick={() => handleCopyBarcode(copy.barcode)}
                                      style={{
                                        background: 'transparent',
                                        border: 'none',
                                        padding: 0,
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '3px',
                                        fontSize: '10px',
                                        fontFamily: 'monospace',
                                        color: 'var(--muted)',
                                        cursor: 'pointer',
                                      }}
                                      title="Copy barcode"
                                    >
                                      {copiedBarcode === copy.barcode ? <Check size={11} color="#10b981" /> : <Copy size={11} />}
                                      <span>{copy.barcode}</span>
                                    </button>
                                    <StatusBadge status={copy.status} />
                                  </div>
                                </div>

                                {onSelectBook && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    iconLeft={<BookOpen size={13} />}
                                    onClick={() => onSelectBook(copy.bookId)}
                                  >
                                    View
                                  </Button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </Card>
            </div>
          )}
        </div>
      )}

      {/* Add Floor Dialog (Staff Only) */}
      <Dialog
        isOpen={showAddFloorDialog}
        onClose={() => setShowAddFloorDialog(false)}
        title="Add Floor Level"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <p style={{ margin: 0, fontSize: '13px', color: 'var(--muted)' }}>
            Create a new floor level for <strong>{currentLibrary?.name}</strong>. You will be able to design its spatial layout in the Floor Plan Studio.
          </p>

          <FormField label="Floor Level Number">
            <TextInput
              type="number"
              value={newFloorNumber}
              onChange={(e) => setNewFloorNumber(parseInt(e.target.value, 10) || 1)}
              min={1}
            />
          </FormField>

          <FormField label="Floor Name / Zone Description">
            <TextInput
              value={newFloorName}
              onChange={(e) => setNewFloorName(e.target.value)}
              placeholder="e.g. Level 2 - Fiction & Media"
            />
          </FormField>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <FormField label="Canvas Width (px)">
              <TextInput
                type="number"
                value={newCanvasWidth}
                onChange={(e) => setNewCanvasWidth(parseInt(e.target.value, 10) || 1000)}
                min={200}
                max={4000}
              />
            </FormField>
            <FormField label="Canvas Height (px)">
              <TextInput
                type="number"
                value={newCanvasHeight}
                onChange={(e) => setNewCanvasHeight(parseInt(e.target.value, 10) || 700)}
                min={200}
                max={4000}
              />
            </FormField>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '12px' }}>
            <Button variant="secondary" onClick={() => setShowAddFloorDialog(false)} disabled={isCreatingFloor}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleCreateFloor} disabled={isCreatingFloor}>
              {isCreatingFloor ? 'Creating...' : 'Create Floor & Open Studio'}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
};

// Simple Door Icon Component for Entrance fixtures
const DoorIcon: React.FC<{ size?: number; style?: React.CSSProperties }> = ({ size = 14, style }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    style={style}
  >
    <path d="M18 20V6a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v14" />
    <path d="M2 20h20" />
    <path d="M14 12v.01" />
  </svg>
);
