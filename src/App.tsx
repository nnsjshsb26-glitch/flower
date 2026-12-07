import { useCallback, useEffect, useRef, useState } from 'react';
import {
  GameState,
  GardenWorld,
  HudSnapshot,
  InputState,
  MinimapFlowerDot,
  PLANTABLE_SPECIES,
  SpeciesId,
} from './game/types';
import { createGardenWorld, getWalkableHeight } from './game/worldGen';
import {
  computeAimTarget,
  computeLightingPalette,
  computeLookAtTarget,
  cycleTimePreset,
  getNearestUndiscoveredClearing,
  plantFlowerAtAim,
  stepGardenSimulation,
  stepTitleCamera,
} from './game/simulation';
import { Ascii3DRenderer } from './game/asciiRenderer';
import { GardenAudio } from './game/audio';
import { clamp } from './game/math';
import { TitleOverlay } from './components/TitleOverlay';
import { HudOverlay } from './components/HudOverlay';
import { PauseModal } from './components/PauseModal';
import { FieldGuideModal } from './components/FieldGuideModal';

const SPECIES_COLOR_MAP: Record<string, string> = Object.fromEntries(
  PLANTABLE_SPECIES.map((s) => [s.id, s.primaryHex])
);

function makeHudSnapshot(world: GardenWorld, pointerLocked: boolean): HudSnapshot {
  const regionObj = world.clearings.find((c) => c.id === world.currentClearingId);
  const plantedDots: MinimapFlowerDot[] = [];
  for (let i = world.flowers.length - 1; i >= 0; i--) {
    const fl = world.flowers[i];
    if (!fl.playerPlanted) break;
    plantedDots.push({
      x: fl.x,
      z: fl.z,
      color: SPECIES_COLOR_MAP[fl.species] ?? '#86efac',
    });
  }

  return {
    regionName: regionObj?.name ?? 'Open Meadow',
    regionSubtitle: regionObj?.subtitle ?? 'Winding limestone paths & tall blossoms',
    discoveredCount: world.discoveredClearings.size,
    totalClearings: world.clearings.length,
    clearings: world.clearings.map((c) => ({
      id: c.id,
      name: c.name,
      subtitle: c.subtitle,
      x: c.x,
      z: c.z,
      discovered: world.discoveredClearings.has(c.id),
      hidden: c.hidden,
    })),
    plantedCount: world.plantedCount,
    plantedDots,
    phaseName: world.lighting.phaseName,
    clockText: world.lighting.clockText,
    selectedSpecies: world.selectedSpecies,
    canPlant: world.aimTarget.canPlantHere,
    aimReason: world.aimTarget.reason,
    lookAt: world.lookAt,
    partingActive: world.player.partingIntensity > 0.22,
    discoveryBanner: world.recentDiscovery
      ? { name: world.recentDiscovery.name, subtitle: world.recentDiscovery.subtitle }
      : null,
    stepsWalked: world.player.stepsWalked,
    pointerLocked,
    playerCoords: {
      x: Math.round(world.player.x),
      z: Math.round(world.player.z),
      yaw: world.player.yaw,
    },
    nearestUndiscovered: getNearestUndiscoveredClearing(world),
  };
}

function getInitialGameState(): GameState {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      return 'playing';
    }
  }
  return 'title';
}

export default function App() {
  const initialMode = getInitialGameState();
  const [gameState, setGameState] = useState<GameState>(initialMode);
  const [muted, setMuted] = useState(false);
  const [showMinimap, setShowMinimap] = useState(true);
  const [showGuide, setShowGuide] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const worldRef = useRef<GardenWorld>(createGardenWorld());
  const rendererRef = useRef<Ascii3DRenderer | null>(null);
  const audioRef = useRef<GardenAudio | null>(null);
  const gameStateRef = useRef<GameState>(initialMode);
  const showGuideRef = useRef(false);
  const pointerLockedRef = useRef(false);

  const inputRef = useRef<InputState>({
    forward: false,
    backward: false,
    left: false,
    right: false,
    turnLeft: false,
    turnRight: false,
    sprint: false,
  });

  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    moved: false,
  });

  const [hud, setHud] = useState<HudSnapshot>(() =>
    makeHudSnapshot(worldRef.current, false)
  );

  const syncHudImmediate = useCallback(() => {
    setHud(makeHudSnapshot(worldRef.current, pointerLockedRef.current));
  }, []);

  const clearInputs = useCallback(() => {
    const inp = inputRef.current;
    inp.forward = false;
    inp.backward = false;
    inp.left = false;
    inp.right = false;
    inp.turnLeft = false;
    inp.turnRight = false;
    inp.sprint = false;
    dragRef.current.active = false;
  }, []);

  const transitionState = useCallback(
    (next: GameState) => {
      gameStateRef.current = next;
      document.body.dataset.state = next;
      setGameState(next);
      if (next !== 'paused') {
        showGuideRef.current = false;
        setShowGuide(false);
      }

      if (next === 'playing') {
        clearInputs();
        audioRef.current?.unlock();
        audioRef.current?.setPaused(false);
        canvasRef.current?.focus();
      } else {
        clearInputs();
        audioRef.current?.setPaused(true);
        if (document.pointerLockElement) {
          document.exitPointerLock?.();
        }
      }
      syncHudImmediate();
    },
    [clearInputs, syncHudImmediate]
  );

  const handleOpenGuide = useCallback(() => {
    showGuideRef.current = true;
    setShowGuide(true);
    clearInputs();
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    syncHudImmediate();
  }, [clearInputs, syncHudImmediate]);

  const handleCloseGuide = useCallback(() => {
    showGuideRef.current = false;
    setShowGuide(false);
    if (gameStateRef.current === 'paused') {
      transitionState('playing');
    } else {
      canvasRef.current?.focus();
      syncHudImmediate();
    }
  }, [transitionState, syncHudImmediate]);

  const handleToggleMinimap = useCallback(() => {
    setShowMinimap((prev) => !prev);
  }, []);

  const handleStartGarden = useCallback(() => {
    const w = worldRef.current;
    // Reset player cleanly to spawn vista when entering from Title
    if (gameStateRef.current === 'title') {
      w.player.x = 0;
      w.player.z = 18.2;
      w.player.y = getWalkableHeight(0, 18.2);
      w.player.vx = 0;
      w.player.vz = 0;
      w.player.yaw = 0;
      w.player.pitch = -0.04;
      w.player.bobAmount = 0;
      computeAimTarget(w);
      computeLookAtTarget(w);
    }
    transitionState('playing');
  }, [transitionState]);

  const handlePlant = useCallback(() => {
    if (gameStateRef.current !== 'playing' || showGuideRef.current) return;
    audioRef.current?.unlock();
    const w = worldRef.current;
    const planted = plantFlowerAtAim(w);
    if (planted) {
      audioRef.current?.playPlantBloom(w.selectedSpecies);
      syncHudImmediate();
    }
  }, [syncHudImmediate]);

  const handleSelectSpecies = useCallback(
    (species: SpeciesId) => {
      worldRef.current.selectedSpecies = species;
      computeAimTarget(worldRef.current);
      syncHudImmediate();
    },
    [syncHudImmediate]
  );

  const handleCycleTime = useCallback(() => {
    const w = worldRef.current;
    w.timeOfDay = cycleTimePreset(w.timeOfDay);
    w.lighting = computeLightingPalette(w.timeOfDay);
    syncHudImmediate();
  }, [syncHudImmediate]);

  const handleSetTimePreset = useCallback(
    (value: number) => {
      const w = worldRef.current;
      w.timeOfDay = value;
      w.lighting = computeLightingPalette(value);
      rendererRef.current?.render(w, false);
      syncHudImmediate();
    },
    [syncHudImmediate]
  );

  const handleToggleMute = useCallback(() => {
    audioRef.current?.unlock();
    const nextMuted = audioRef.current ? audioRef.current.toggleMute() : false;
    setMuted(nextMuted);
  }, []);

  const handleResetGarden = useCallback(() => {
    worldRef.current = createGardenWorld();
    computeAimTarget(worldRef.current);
    computeLookAtTarget(worldRef.current);
    transitionState('playing');
  }, [transitionState]);

  const handleReturnTitle = useCallback(() => {
    transitionState('title');
  }, [transitionState]);

  // Keep refs to callbacks for stable single-mount event/animation setup
  const handlersRef = useRef({
    handleStartGarden,
    handlePlant,
    handleSelectSpecies,
    handleCycleTime,
    handleToggleMute,
    handleToggleMinimap,
    handleOpenGuide,
    handleCloseGuide,
    transitionState,
    clearInputs,
    syncHudImmediate,
  });

  useEffect(() => {
    handlersRef.current = {
      handleStartGarden,
      handlePlant,
      handleSelectSpecies,
      handleCycleTime,
      handleToggleMute,
      handleToggleMinimap,
      handleOpenGuide,
      handleCloseGuide,
      transitionState,
      clearInputs,
      syncHudImmediate,
    };
  }, [
    handleStartGarden,
    handlePlant,
    handleSelectSpecies,
    handleCycleTime,
    handleToggleMute,
    handleToggleMinimap,
    handleOpenGuide,
    handleCloseGuide,
    transitionState,
    clearInputs,
    syncHudImmediate,
  ]);

  // Mount Canvas Renderer, Audio, ResizeObserver, Input Listeners, and 60fps Loop ONCE
  useEffect(() => {
    document.body.dataset.state = gameStateRef.current;

    const canvas = canvasRef.current;
    if (!canvas) return;

    const renderer = new Ascii3DRenderer(canvas);
    rendererRef.current = renderer;
    const audio = new GardenAudio();
    audioRef.current = audio;

    if (gameStateRef.current === 'playing') {
      computeAimTarget(worldRef.current);
      computeLookAtTarget(worldRef.current);
      handlersRef.current.syncHudImmediate();
    }

    // Re-bake glyph masks once webfont JetBrains Mono finishes loading
    if (document.fonts && document.fonts.ready) {
      void document.fonts.ready.then(() => {
        rendererRef.current?.rebuildFontAtlas();
      });
    }

    const handleResize = () => {
      renderer.resize(window.innerWidth, window.innerHeight);
      renderer.render(worldRef.current, gameStateRef.current === 'playing');
    };
    window.addEventListener('resize', handleResize);

    const onPointerLockChange = () => {
      pointerLockedRef.current = document.pointerLockElement === canvas;
      handlersRef.current.syncHudImmediate();
    };
    document.addEventListener('pointerlockchange', onPointerLockChange);

    const onKeyDown = (e: KeyboardEvent) => {
      const state = gameStateRef.current;
      const code = e.code;

      if (state === 'title') {
        if (code === 'Enter' || code === 'Space') {
          e.preventDefault();
          handlersRef.current.handleStartGarden();
        }
        return;
      }

      if (code === 'KeyH') {
        if (!e.repeat) {
          e.preventDefault();
          if (showGuideRef.current) {
            handlersRef.current.handleCloseGuide();
          } else {
            handlersRef.current.handleOpenGuide();
          }
        }
        return;
      }

      if (code === 'Escape' || code === 'KeyP') {
        e.preventDefault();
        if (showGuideRef.current) {
          handlersRef.current.handleCloseGuide();
          return;
        }
        if (state === 'playing') {
          handlersRef.current.transitionState('paused');
        } else if (state === 'paused') {
          handlersRef.current.transitionState('playing');
        }
        return;
      }

      if (state !== 'playing' || showGuideRef.current) return;

      const inp = inputRef.current;
      switch (code) {
        case 'KeyW':
        case 'ArrowUp':
          inp.forward = true;
          break;
        case 'KeyS':
        case 'ArrowDown':
          inp.backward = true;
          break;
        case 'KeyA':
          inp.left = true;
          break;
        case 'KeyD':
          inp.right = true;
          break;
        case 'ArrowLeft':
          inp.turnLeft = true;
          break;
        case 'ArrowRight':
          inp.turnRight = true;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          inp.sprint = true;
          break;
        case 'KeyE':
        case 'KeyF':
        case 'Space':
          if (!e.repeat) {
            e.preventDefault();
            handlersRef.current.handlePlant();
          }
          break;
        case 'KeyT':
          if (!e.repeat) {
            handlersRef.current.handleCycleTime();
          }
          break;
        case 'KeyM':
          if (!e.repeat) {
            handlersRef.current.handleToggleMute();
          }
          break;
        case 'Tab':
          if (!e.repeat) {
            e.preventDefault();
            handlersRef.current.handleToggleMinimap();
          }
          break;
        case 'Digit1':
        case 'Digit2':
        case 'Digit3':
        case 'Digit4':
        case 'Digit5':
        case 'Digit6': {
          const idx = Number(code.slice(5)) - 1;
          const sp = PLANTABLE_SPECIES[idx];
          if (sp) handlersRef.current.handleSelectSpecies(sp.id);
          break;
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const inp = inputRef.current;
      switch (e.code) {
        case 'KeyW':
        case 'ArrowUp':
          inp.forward = false;
          break;
        case 'KeyS':
        case 'ArrowDown':
          inp.backward = false;
          break;
        case 'KeyA':
          inp.left = false;
          break;
        case 'KeyD':
          inp.right = false;
          break;
        case 'ArrowLeft':
          inp.turnLeft = false;
          break;
        case 'ArrowRight':
          inp.turnRight = false;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          inp.sprint = false;
          break;
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      if (gameStateRef.current !== 'playing' || showGuideRef.current) return;
      const w = worldRef.current;

      if (pointerLockedRef.current) {
        w.player.yaw += e.movementX * 0.0028;
        w.player.pitch = clamp(w.player.pitch - e.movementY * 0.0024, -0.78, 0.72);
        return;
      }

      if (dragRef.current.active) {
        const dx = e.clientX - dragRef.current.lastX;
        const dy = e.clientY - dragRef.current.lastY;
        dragRef.current.lastX = e.clientX;
        dragRef.current.lastY = e.clientY;
        if (
          Math.hypot(
            e.clientX - dragRef.current.startX,
            e.clientY - dragRef.current.startY
          ) > 5
        ) {
          dragRef.current.moved = true;
        }
        w.player.yaw += dx * 0.0046;
        w.player.pitch = clamp(w.player.pitch - dy * 0.0038, -0.78, 0.72);
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      if (gameStateRef.current !== 'playing' || showGuideRef.current) return;
      if (e.target !== canvas) return;
      if (e.button !== 0) return;

      audioRef.current?.unlock();

      if (pointerLockedRef.current) {
        handlersRef.current.handlePlant();
        return;
      }

      dragRef.current.active = true;
      dragRef.current.startX = e.clientX;
      dragRef.current.startY = e.clientY;
      dragRef.current.lastX = e.clientX;
      dragRef.current.lastY = e.clientY;
      dragRef.current.moved = false;
    };

    const onMouseUp = (e: MouseEvent) => {
      if (!dragRef.current.active) return;
      const wasClick = !dragRef.current.moved;
      dragRef.current.active = false;

      if (wasClick && gameStateRef.current === 'playing' && e.target === canvas) {
        handlersRef.current.handlePlant();
        // Gently request pointer lock for effortless 360 first-person look
        try {
          canvas.requestPointerLock?.();
        } catch {
          // Ignore if sandboxed iframe restricts pointer lock; drag-look remains active
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (gameStateRef.current !== 'playing' || showGuideRef.current) return;
      const curIdx = PLANTABLE_SPECIES.findIndex(
        (s) => s.id === worldRef.current.selectedSpecies
      );
      const dir = e.deltaY > 0 ? 1 : -1;
      const nextIdx = (curIdx + dir + PLANTABLE_SPECIES.length) % PLANTABLE_SPECIES.length;
      handlersRef.current.handleSelectSpecies(PLANTABLE_SPECIES[nextIdx].id);
    };

    // Touch look support on mobile/tablet
    let touchLastX = 0;
    let touchLastY = 0;
    const onTouchStart = (e: TouchEvent) => {
      if (gameStateRef.current !== 'playing' || e.target !== canvas) return;
      if (e.touches.length === 1) {
        touchLastX = e.touches[0].clientX;
        touchLastY = e.touches[0].clientY;
      }
    };
    const onTouchMove = (e: TouchEvent) => {
      if (gameStateRef.current !== 'playing' || e.target !== canvas) return;
      if (e.touches.length === 1) {
        const dx = e.touches[0].clientX - touchLastX;
        const dy = e.touches[0].clientY - touchLastY;
        touchLastX = e.touches[0].clientX;
        touchLastY = e.touches[0].clientY;
        worldRef.current.player.yaw += dx * 0.0052;
        worldRef.current.player.pitch = clamp(
          worldRef.current.player.pitch - dy * 0.0044,
          -0.78,
          0.72
        );
      }
    };

    const onBlur = () => handlersRef.current.clearInputs();
    const onVisibility = () => {
      if (document.hidden) handlersRef.current.clearInputs();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);

    // Main 60fps simulation + ASCII 3D rendering loop
    let rafId = 0;
    let lastTime = performance.now();
    let hudTimer = 0;

    const frame = (now: number) => {
      const rawDt = (now - lastTime) / 1000;
      lastTime = now;
      const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

      const state = gameStateRef.current;
      const w = worldRef.current;

      if (state === 'title') {
        stepTitleCamera(w, dt);
        renderer.render(w, false);
      } else if (state === 'playing' && !showGuideRef.current) {
        const ev = stepGardenSimulation(w, inputRef.current, dt);
        renderer.render(w, true);

        audio.updateAmbience(w.time, ev.partingStrength, w.lighting.nightFactor);
        if (ev.footstep) audio.playFootstep();
        if (ev.discoveredClearing) {
          audio.playDiscoveryChord();
          handlersRef.current.syncHudImmediate();
        }

        hudTimer += dt;
        if (hudTimer >= 0.14) {
          hudTimer = 0;
          handlersRef.current.syncHudImmediate();
        }
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      audio.dispose();
    };
  }, []);

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-black">
      {/* Dedicated isolated 3D ASCII Canvas viewport */}
      <canvas
        ref={canvasRef}
        data-testid="ascii-canvas"
        tabIndex={0}
        aria-label="Verdant 3D ASCII Floral Garden viewport"
        className="block w-full h-full bg-black outline-none cursor-crosshair"
        style={{ imageRendering: 'pixelated' }}
      />

      {gameState === 'title' && <TitleOverlay onStart={handleStartGarden} />}

      {gameState === 'playing' && !showGuide && (
        <HudOverlay
          hud={hud}
          muted={muted}
          showMinimap={showMinimap}
          onSelectSpecies={handleSelectSpecies}
          onPlant={handlePlant}
          onCycleTime={handleCycleTime}
          onToggleMute={handleToggleMute}
          onToggleMinimap={handleToggleMinimap}
          onOpenGuide={handleOpenGuide}
          onPause={() => transitionState('paused')}
        />
      )}

      {gameState === 'paused' && !showGuide && (
        <PauseModal
          hud={hud}
          onResume={() => transitionState('playing')}
          onOpenGuide={handleOpenGuide}
          onSetTimePreset={handleSetTimePreset}
          onResetGarden={handleResetGarden}
          onReturnTitle={handleReturnTitle}
        />
      )}

      {showGuide && <FieldGuideModal hud={hud} onClose={handleCloseGuide} />}
    </main>
  );
}
