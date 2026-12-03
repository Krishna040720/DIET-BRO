import type {
  AppStateData,
  FoodLogEntry,
  WeightEntry,
} from "../shared/types.js";

const CACHE_KEY = "dietbro_cached_state_v1";
const QUEUE_KEY = "dietbro_offline_queue_v1";

export type OfflineAction =
  | {
      id: string;
      type: "add_logs";
      entries: FoodLogEntry[];
      createdAt: string;
    }
  | {
      id: string;
      type: "set_water";
      date: string;
      ml: number;
      createdAt: string;
    }
  | {
      id: string;
      type: "log_weight";
      entry: WeightEntry;
      createdAt: string;
    };

export interface SyncExecutor {
  addLogs: (entries: FoodLogEntry[]) => Promise<AppStateData>;
  setWater: (date: string, ml: number) => Promise<AppStateData>;
  logWeight: (entry: WeightEntry) => Promise<AppStateData>;
}

export function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network request failed") ||
    msg.includes("load failed")
  );
}

export function saveCachedState(
  state: AppStateData,
  storage: Pick<Storage, "setItem"> = localStorage
): void {
  try {
    storage.setItem(CACHE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export function loadCachedState(
  storage: Pick<Storage, "getItem"> = localStorage
): AppStateData | null {
  try {
    const raw = storage.getItem(CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as AppStateData;
  } catch {
    return null;
  }
}

export function getSyncQueue(
  storage: Pick<Storage, "getItem"> = localStorage
): OfflineAction[] {
  try {
    const raw = storage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineAction[]) : [];
  } catch {
    return [];
  }
}

export function saveSyncQueue(
  queue: OfflineAction[],
  storage: Pick<Storage, "setItem"> = localStorage
): void {
  try {
    storage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // ignore quota errors
  }
}

export function applyOptimisticAction(
  state: AppStateData,
  action: OfflineAction
): AppStateData {
  if (action.type === "add_logs") {
    return {
      ...state,
      logs: [...state.logs, ...action.entries],
    };
  }
  if (action.type === "set_water") {
    return {
      ...state,
      waterByDate: {
        ...state.waterByDate,
        [action.date]: Math.max(0, Math.round(action.ml)),
      },
    };
  }
  const existingIdx = state.weightHistory.findIndex(
    (w) => w.date === action.entry.date
  );
  const nextWeights = [...state.weightHistory];
  if (existingIdx >= 0) {
    nextWeights[existingIdx] = action.entry;
  } else {
    nextWeights.push(action.entry);
  }
  nextWeights.sort((a, b) => a.date.localeCompare(b.date));
  const latest = nextWeights[nextWeights.length - 1];
  return {
    ...state,
    weightHistory: nextWeights,
    profile: latest ? { ...state.profile, weightKg: latest.weightKg } : state.profile,
  };
}

export function enqueueOfflineAction(
  currentState: AppStateData,
  action: OfflineAction,
  storage: Pick<Storage, "getItem" | "setItem"> = localStorage
): { nextState: AppStateData; queue: OfflineAction[] } {
  const queue = [...getSyncQueue(storage), action];
  saveSyncQueue(queue, storage);
  const nextState = applyOptimisticAction(currentState, action);
  saveCachedState(nextState, storage);
  return { nextState, queue };
}

export async function flushSyncQueue(
  executor: SyncExecutor,
  storage: Pick<Storage, "getItem" | "setItem"> = localStorage
): Promise<{
  syncedCount: number;
  remainingQueue: OfflineAction[];
  latestState: AppStateData | null;
}> {
  const queue = getSyncQueue(storage);
  if (queue.length === 0) {
    return { syncedCount: 0, remainingQueue: [], latestState: null };
  }

  let syncedCount = 0;
  let latestState: AppStateData | null = null;
  const remainingQueue: OfflineAction[] = [];

  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    try {
      if (item.type === "add_logs") {
        latestState = await executor.addLogs(item.entries);
      } else if (item.type === "set_water") {
        latestState = await executor.setWater(item.date, item.ml);
      } else if (item.type === "log_weight") {
        latestState = await executor.logWeight(item.entry);
      }
      syncedCount += 1;
    } catch {
      // Stop on failure and keep remaining items in exact order
      remainingQueue.push(...queue.slice(i));
      break;
    }
  }

  saveSyncQueue(remainingQueue, storage);
  if (latestState) {
    saveCachedState(latestState, storage);
  }

  return { syncedCount, remainingQueue, latestState };
}
