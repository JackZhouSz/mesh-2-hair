import { useCallback, useRef, useState } from 'react';
import type { ModelTransformSnapshot } from '../types';

export interface StudioHistoryEnvelope<TPluginState> {
  modelTransform: ModelTransformSnapshot;
  pluginState: TPluginState;
}

export interface StudioHistoryStatus {
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
}

const DEFAULT_MAX_ENTRIES = 60;
const DEFAULT_COALESCE_WINDOW_MS = 550;

export function createIdentityTransform(): ModelTransformSnapshot {
  return {
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  };
}

export function cloneTransformSnapshot(
  t: ModelTransformSnapshot
): ModelTransformSnapshot {
  return {
    position: [t.position[0], t.position[1], t.position[2]],
    rotation: [t.rotation[0], t.rotation[1], t.rotation[2]],
    scale: [t.scale[0], t.scale[1], t.scale[2]],
  };
}

export function areTransformsEqual(
  a: ModelTransformSnapshot,
  b: ModelTransformSnapshot
): boolean {
  const eps = 1e-5;
  for (let i = 0; i < 3; i++) {
    if (
      Math.abs(a.position[i] - b.position[i]) > eps ||
      Math.abs(a.rotation[i] - b.rotation[i]) > eps ||
      Math.abs(a.scale[i] - b.scale[i]) > eps
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Generic Undo/Redo history manager for `@vibegameengine/studio-engine` combining core workspace
 * transforms with arbitrary plugin state slices and time-windowed slider coalescing.
 */
export function useStudioHistory<TPluginState>(
  initialPluginState: TPluginState,
  clonePluginState: (state: TPluginState) => TPluginState,
  initialTransform: ModelTransformSnapshot = createIdentityTransform(),
  maxEntries = DEFAULT_MAX_ENTRIES,
  coalesceWindowMs = DEFAULT_COALESCE_WINDOW_MS
) {
  const cloneEnvelope = useCallback(
    (
      env: StudioHistoryEnvelope<TPluginState>
    ): StudioHistoryEnvelope<TPluginState> => ({
      modelTransform: cloneTransformSnapshot(env.modelTransform),
      pluginState: clonePluginState(env.pluginState),
    }),
    [clonePluginState]
  );

  const stateRef = useRef<{
    past: StudioHistoryEnvelope<TPluginState>[];
    present: StudioHistoryEnvelope<TPluginState>;
    future: StudioHistoryEnvelope<TPluginState>[];
    lastCoalesceKey: string | null;
    lastCoalesceTime: number;
  }>({
    past: [],
    present: {
      modelTransform: cloneTransformSnapshot(initialTransform),
      pluginState: clonePluginState(initialPluginState),
    },
    future: [],
    lastCoalesceKey: null,
    lastCoalesceTime: 0,
  });

  const [status, setStatus] = useState<StudioHistoryStatus>({
    canUndo: false,
    canRedo: false,
    undoCount: 0,
    redoCount: 0,
  });

  const syncStatus = useCallback(() => {
    const s = stateRef.current;
    setStatus({
      canUndo: s.past.length > 0,
      canRedo: s.future.length > 0,
      undoCount: s.past.length,
      redoCount: s.future.length,
    });
  }, []);

  const getPresent = useCallback((): StudioHistoryEnvelope<TPluginState> => {
    return stateRef.current.present;
  }, []);

  const commit = useCallback(
    (
      updater: (
        prev: StudioHistoryEnvelope<TPluginState>
      ) => StudioHistoryEnvelope<TPluginState>,
      coalesceKey?: string
    ): StudioHistoryEnvelope<TPluginState> => {
      const s = stateRef.current;
      const prev = s.present;
      const next = cloneEnvelope(updater(prev));
      const now = performance.now();

      const canCoalesce =
        Boolean(coalesceKey) &&
        s.past.length > 0 &&
        s.lastCoalesceKey === coalesceKey &&
        now - s.lastCoalesceTime < coalesceWindowMs;

      if (canCoalesce) {
        s.present = next;
        s.future = [];
        s.lastCoalesceTime = now;
      } else {
        s.past.push(prev);
        if (s.past.length > maxEntries) {
          s.past.shift();
        }
        s.present = next;
        s.future = [];
        s.lastCoalesceKey = coalesceKey ?? null;
        s.lastCoalesceTime = coalesceKey ? now : 0;
      }

      syncStatus();
      return next;
    },
    [cloneEnvelope, coalesceWindowMs, maxEntries, syncStatus]
  );

  const undo = useCallback((): {
    prev: StudioHistoryEnvelope<TPluginState>;
    next: StudioHistoryEnvelope<TPluginState>;
  } | null => {
    const s = stateRef.current;
    if (s.past.length === 0) return null;

    const prev = s.present;
    const next = s.past.pop()!;
    s.future.push(prev);
    s.present = next;
    s.lastCoalesceKey = null;
    s.lastCoalesceTime = 0;

    syncStatus();
    return { prev, next };
  }, [syncStatus]);

  const redo = useCallback((): {
    prev: StudioHistoryEnvelope<TPluginState>;
    next: StudioHistoryEnvelope<TPluginState>;
  } | null => {
    const s = stateRef.current;
    if (s.future.length === 0) return null;

    const prev = s.present;
    const next = s.future.pop()!;
    s.past.push(prev);
    if (s.past.length > maxEntries) {
      s.past.shift();
    }
    s.present = next;
    s.lastCoalesceKey = null;
    s.lastCoalesceTime = 0;

    syncStatus();
    return { prev, next };
  }, [maxEntries, syncStatus]);

  const reset = useCallback(
    (snapshot: StudioHistoryEnvelope<TPluginState>) => {
      stateRef.current = {
        past: [],
        present: cloneEnvelope(snapshot),
        future: [],
        lastCoalesceKey: null,
        lastCoalesceTime: 0,
      };
      syncStatus();
    },
    [cloneEnvelope, syncStatus]
  );

  return {
    status,
    getPresent,
    commit,
    undo,
    redo,
    reset,
  };
}
