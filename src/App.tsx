import {
  BarChart3,
  Bell,
  Camera,
  CloudOff,
  Home,
  Moon,
  PlusCircle,
  RefreshCw,
  Settings,
  Sparkles,
  Sun,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type GeminiConfigStatus, type RecentFoodItem } from "./api";
import { FastLogView } from "./components/FastLogView";
import { HomeView } from "./components/HomeView";
import { OnboardingView } from "./components/OnboardingView";
import { ProgressView } from "./components/ProgressView";
import { ScanView } from "./components/ScanView";
import { CustomFoodModal, SettingsModal } from "./components/SettingsModal";
import { SuggestionsView } from "./components/SuggestionsView";
import {
  calculateTargets,
  DEFAULT_PROFILE,
  getTodayIsoDate,
  MEDICAL_DISCLAIMER,
  scaleMacros,
  sumLogs,
} from "./shared/nutritionEngine";
import type {
  AppStateData,
  DayType,
  FavoriteMeal,
  FoodItem,
  FoodLogEntry,
  MealSlot,
  StreakSummary,
  UserProfile,
  WeightEntry,
} from "./shared/types";
import {
  findDueMealReminder,
  loadReminderPrefs,
  markReminderFiredToday,
  saveReminderPrefs,
  type MealReminderConfig,
} from "./utils/mealReminders";
import {
  enqueueOfflineAction,
  flushSyncQueue,
  getSyncQueue,
  isLikelyNetworkError,
  loadCachedState,
  saveCachedState,
} from "./utils/offlineSync";

type ActiveTab = "home" | "scan" | "log" | "suggestions" | "progress";

export function App() {
  const [state, setState] = useState<AppStateData>(() => {
    return (
      loadCachedState() ?? {
        profile: DEFAULT_PROFILE,
        logs: [],
        customFoods: [],
        favoriteMeals: [],
        weightHistory: [],
        waterByDate: {},
      }
    );
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [configStatus, setConfigStatus] = useState<GeminiConfigStatus | null>(
    null
  );
  const [recents, setRecents] = useState<RecentFoodItem[]>([]);
  const [streaks, setStreaks] = useState<StreakSummary | null>(null);

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(
    () => getSyncQueue().length
  );
  const [syncingNow, setSyncingNow] = useState(false);

  const [reminders, setReminders] = useState<MealReminderConfig[]>(() =>
    loadReminderPrefs()
  );
  const [activeReminderBanner, setActiveReminderBanner] = useState<string | null>(
    null
  );

  const [showOnboarding, setShowOnboarding] = useState<boolean>(() => {
    return localStorage.getItem("dietbro_onboarded") !== "true";
  });
  const [activeTab, setActiveTab] = useState<ActiveTab>("home");
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    getTodayIsoDate()
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [customFoodOpen, setCustomFoodOpen] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const saved = localStorage.getItem("dietbro_theme");
    return saved === "dark" ? "dark" : "light";
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("dietbro_theme", theme);
  }, [theme]);

  const todayDate = getTodayIsoDate();

  const refreshDerivedMeta = useCallback(async () => {
    try {
      const [rec, str] = await Promise.all([
        api.getRecents(12),
        api.getStreaks(todayDate),
      ]);
      setRecents(rec.recents);
      setStreaks(str);
    } catch {
      // ignore when offline
    }
  }, [todayDate]);

  const handleFlushSyncQueue = useCallback(async () => {
    if (getSyncQueue().length === 0) return;
    setSyncingNow(true);
    try {
      const res = await flushSyncQueue({
        addLogs: api.addLogs,
        setWater: api.setWater,
        logWeight: api.logWeight,
      });
      setPendingSyncCount(res.remainingQueue.length);
      if (res.latestState) {
        setState(res.latestState);
        saveCachedState(res.latestState);
        void refreshDerivedMeta();
      }
    } finally {
      setSyncingNow(false);
    }
  }, [refreshDerivedMeta]);

  useEffect(() => {
    function onOnline() {
      setIsOnline(true);
      void handleFlushSyncQueue();
    }
    function onOffline() {
      setIsOnline(false);
    }
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [handleFlushSyncQueue]);

  useEffect(() => {
    Promise.all([
      api.getState(),
      api.getConfig(),
      api.getRecents(12),
      api.getStreaks(todayDate),
    ])
      .then(([st, cfg, rec, str]) => {
        setState(st);
        saveCachedState(st);
        setConfigStatus(cfg);
        setRecents(rec.recents);
        setStreaks(str);
        setLoadError(null);
        if (st.logs.length > 0) {
          setShowOnboarding(false);
          localStorage.setItem("dietbro_onboarded", "true");
        }
        if (getSyncQueue().length > 0) {
          void handleFlushSyncQueue();
        }
      })
      .catch((err) => {
        const cached = loadCachedState();
        if (cached) {
          setState(cached);
          setLoadError(null);
        } else {
          setLoadError((err as Error).message);
        }
      })
      .finally(() => setLoading(false));
  }, [todayDate, handleFlushSyncQueue]);

  // Meal-time reminder ticker (checks every 30s)
  useEffect(() => {
    function checkReminders() {
      const due = findDueMealReminder(reminders, new Date(), todayDate);
      if (!due) return;
      markReminderFiredToday(due.meal, todayDate);
      const text = `Time for ${due.label} (${due.time}) — scan or log whenever you eat.`;
      setActiveReminderBanner(text);
      if (
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
      ) {
        try {
          new Notification("Diet bro", { body: text });
        } catch {
          // ignore blocked desktop notification
        }
      }
    }
    checkReminders();
    const timer = setInterval(checkReminders, 30000);
    return () => clearInterval(timer);
  }, [reminders, todayDate]);

  function handleUpdateReminders(next: MealReminderConfig[]) {
    setReminders(next);
    saveReminderPrefs(next);
  }

  function handleTestReminder() {
    const text =
      "Sample meal reminder — tap Scan or Quick Log whenever you are ready to eat.";
    setActiveReminderBanner(text);
    if (
      typeof Notification !== "undefined" &&
      Notification.permission === "granted"
    ) {
      try {
        new Notification("Diet bro", { body: text });
      } catch {
        // ignore
      }
    }
  }

  const targets = useMemo(
    () => calculateTargets(state.profile),
    [state.profile]
  );

  const dayLogs = useMemo(
    () => state.logs.filter((l) => l.date === selectedDate),
    [state.logs, selectedDate]
  );

  const consumed = useMemo(() => sumLogs(dayLogs), [dayLogs]);
  const waterMl = state.waterByDate?.[selectedDate] ?? 0;

  async function handleCompleteOnboarding(profile: UserProfile) {
    const updated = await api.saveProfile(profile);
    setState(updated);
    saveCachedState(updated);
    localStorage.setItem("dietbro_onboarded", "true");
    setShowOnboarding(false);
  }

  async function handleToggleMode() {
    const nextMode = state.profile.mode === "gym" ? "everyday" : "gym";
    const updated = await api.saveProfile({
      ...state.profile,
      mode: nextMode,
    });
    setState(updated);
    saveCachedState(updated);
  }

  async function handleSwitchDayType(dayType: DayType) {
    const updated = await api.saveProfile({
      ...state.profile,
      dayType,
    });
    setState(updated);
    saveCachedState(updated);
  }

  async function handleAddLogs(entries: FoodLogEntry[]) {
    try {
      if (!isOnline) throw new Error("Failed to fetch (offline)");
      const updated = await api.addLogs(entries);
      setState(updated);
      saveCachedState(updated);
      void refreshDerivedMeta();
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        const res = enqueueOfflineAction(state, {
          id: crypto.randomUUID(),
          type: "add_logs",
          entries,
          createdAt: new Date().toISOString(),
        });
        setState(res.nextState);
        setPendingSyncCount(res.queue.length);
      } else {
        throw err;
      }
    }
  }

  async function handleUpdateLog(id: string, patch: Partial<FoodLogEntry>) {
    const updated = await api.updateLog(id, patch);
    setState(updated);
    saveCachedState(updated);
  }

  async function handleDeleteLog(id: string) {
    const updated = await api.deleteLog(id);
    setState(updated);
    saveCachedState(updated);
    void refreshDerivedMeta();
  }

  async function handleQuickLogRecent(
    recent: RecentFoodItem,
    meal: MealSlot = "snack"
  ) {
    const macros = scaleMacros(recent.per100g, recent.grams);
    await handleAddLogs([
      {
        id: crypto.randomUUID(),
        date: selectedDate,
        meal,
        name: recent.name,
        foodId: recent.foodId,
        grams: recent.grams,
        ...macros,
        per100g: recent.per100g,
        microsPer100g: recent.microsPer100g,
        dataSource: recent.dataSource,
        isEstimated: false,
        estimateLabel: "verified",
        source: recent.source,
        createdAt: new Date().toISOString(),
      },
    ]);
  }

  async function handleQuickLogFavorite(fav: FavoriteMeal) {
    const entries: FoodLogEntry[] = fav.items.map((item) => {
      const macros = scaleMacros(item.per100g, item.grams);
      return {
        id: crypto.randomUUID(),
        date: selectedDate,
        meal: fav.meal,
        name: item.name,
        foodId: item.foodId,
        grams: item.grams,
        ...macros,
        per100g: item.per100g,
        microsPer100g: item.microsPer100g,
        dataSource: item.dataSource,
        isEstimated: false,
        estimateLabel: "verified",
        source: item.source ?? "verified_db",
        createdAt: new Date().toISOString(),
      };
    });
    await handleAddLogs(entries);
  }

  async function handleSaveFavoriteFromMeal(
    meal: MealSlot,
    entries: FoodLogEntry[]
  ) {
    if (entries.length === 0) return;
    const title =
      entries.length === 1
        ? entries[0].name
        : `${meal.charAt(0).toUpperCase() + meal.slice(1)} (${entries.length} items)`;
    const res = await api.saveFavorite({
      id: `fav-${crypto.randomUUID().slice(0, 8)}`,
      name: title,
      meal,
      items: entries.map((e) => ({
        name: e.name,
        foodId: e.foodId,
        grams: e.grams,
        per100g: e.per100g,
        microsPer100g: e.microsPer100g,
        dataSource: e.dataSource,
        source: e.source,
      })),
      createdAt: new Date().toISOString(),
    });
    setState(res.state);
    saveCachedState(res.state);
  }

  async function handleDeleteFavorite(id: string) {
    const res = await api.deleteFavorite(id);
    setState(res.state);
    saveCachedState(res.state);
  }

  async function handleCopyYesterday(): Promise<number> {
    const res = await api.copyYesterday(selectedDate);
    setState(res.state);
    saveCachedState(res.state);
    void refreshDerivedMeta();
    return res.copiedCount;
  }

  async function handleAdjustWater(deltaMl: number) {
    const nextMl = Math.max(0, waterMl + deltaMl);
    try {
      if (!isOnline) throw new Error("Failed to fetch (offline)");
      const updated = await api.setWater(selectedDate, nextMl);
      setState(updated);
      saveCachedState(updated);
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        const res = enqueueOfflineAction(state, {
          id: crypto.randomUUID(),
          type: "set_water",
          date: selectedDate,
          ml: nextMl,
          createdAt: new Date().toISOString(),
        });
        setState(res.nextState);
        setPendingSyncCount(res.queue.length);
      } else {
        throw err;
      }
    }
  }

  async function handleLogWeight(entry: WeightEntry) {
    try {
      if (!isOnline) throw new Error("Failed to fetch (offline)");
      const updated = await api.logWeight(entry);
      setState(updated);
      saveCachedState(updated);
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        const res = enqueueOfflineAction(state, {
          id: crypto.randomUUID(),
          type: "log_weight",
          entry,
          createdAt: new Date().toISOString(),
        });
        setState(res.nextState);
        setPendingSyncCount(res.queue.length);
      } else {
        throw err;
      }
    }
  }

  async function handleSaveCustomFood(food: FoodItem) {
    const updated = await api.saveCustomFood(food);
    setState(updated);
    saveCachedState(updated);
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-seal" aria-hidden="true">
            D
          </div>
          <div>
            <h1>Diet bro</h1>
            <p className="brand-meta tabular">
              {state.profile.name} · {state.profile.age}y ·{" "}
              {state.profile.heightCm}cm · {state.profile.weightKg}kg
            </p>
          </div>
        </div>

        {!showOnboarding && (
          <nav className="desktop-nav" aria-label="Main navigation">
            <button
              type="button"
              className={`nav-pill ${activeTab === "home" ? "active" : ""}`}
              onClick={() => setActiveTab("home")}
            >
              <Home size={14} /> Home
            </button>
            <button
              type="button"
              className={`nav-pill ${activeTab === "scan" ? "active" : ""}`}
              onClick={() => setActiveTab("scan")}
            >
              <Camera size={14} /> Scan
            </button>
            <button
              type="button"
              className={`nav-pill ${activeTab === "log" ? "active" : ""}`}
              onClick={() => setActiveTab("log")}
            >
              <PlusCircle size={14} /> Log
            </button>
            <button
              type="button"
              className={`nav-pill ${activeTab === "suggestions" ? "active" : ""}`}
              onClick={() => setActiveTab("suggestions")}
            >
              <Sparkles size={14} /> Ideas
            </button>
            <button
              type="button"
              className={`nav-pill ${activeTab === "progress" ? "active" : ""}`}
              onClick={() => setActiveTab("progress")}
            >
              <BarChart3 size={14} /> Progress
            </button>
          </nav>
        )}

        <div className="topbar-right">
          {(!isOnline || pendingSyncCount > 0) && (
            <button
              type="button"
              className="status-pill status-low"
              onClick={handleFlushSyncQueue}
              disabled={!isOnline || syncingNow}
              title="Offline queue — syncs automatically when online"
            >
              {!isOnline ? <CloudOff size={12} /> : <RefreshCw size={12} />}
              {!isOnline
                ? `Offline (${pendingSyncCount} queued)`
                : syncingNow
                  ? "Syncing..."
                  : `Sync ${pendingSyncCount}`}
            </button>
          )}

          {!showOnboarding && (
            <button
              type="button"
              className={`mode-switch-pill ${state.profile.mode}`}
              onClick={handleToggleMode}
              title="Switch between Gym mode and Everyday mode"
            >
              <span className="mode-dot" />
              {state.profile.mode === "gym" ? "Gym mode" : "Everyday mode"}
            </button>
          )}

          <button
            type="button"
            className="icon-btn"
            onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
            aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`}
          >
            {theme === "light" ? <Moon size={15} /> : <Sun size={15} />}
          </button>

          <button
            type="button"
            className="icon-btn"
            onClick={() => setSettingsOpen(true)}
            aria-label="Open settings"
          >
            <Settings size={15} />
          </button>
        </div>
      </header>

      <main className="main-container">
        {activeReminderBanner && (
          <div
            className="notice-sage inline-row"
            style={{ justifyContent: "space-between" }}
            role="status"
          >
            <div className="inline-row">
              <Bell size={15} />
              <span>{activeReminderBanner}</span>
            </div>
            <div className="inline-row">
              <button
                type="button"
                className="btn-outline small"
                onClick={() => {
                  setActiveReminderBanner(null);
                  setActiveTab("log");
                }}
              >
                Quick Log
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setActiveReminderBanner(null)}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {loadError && (
          <div className="notice-calm" role="alert">
            Could not reach local backend ({loadError}).
          </div>
        )}

        {loading ? (
          <div className="ledger-card" style={{ textAlign: "center" }}>
            Loading Diet bro...
          </div>
        ) : showOnboarding ? (
          <OnboardingView
            initialProfile={state.profile}
            onComplete={handleCompleteOnboarding}
            onCancel={
              localStorage.getItem("dietbro_onboarded") === "true"
                ? () => setShowOnboarding(false)
                : undefined
            }
          />
        ) : (
          <>
            {activeTab === "home" && (
              <HomeView
                profile={state.profile}
                selectedDate={selectedDate}
                todayDate={todayDate}
                onChangeDate={setSelectedDate}
                targets={targets}
                consumed={consumed}
                dayLogs={dayLogs}
                waterMl={waterMl}
                streaks={streaks}
                recents={recents}
                favoriteMeals={state.favoriteMeals}
                onSwitchDayType={handleSwitchDayType}
                onAdjustWater={handleAdjustWater}
                onQuickLogRecent={(r) => handleQuickLogRecent(r, "snack")}
                onQuickLogFavorite={handleQuickLogFavorite}
                onCopyYesterday={handleCopyYesterday}
                onUpdateLog={handleUpdateLog}
                onDeleteLog={handleDeleteLog}
                onSaveFavoriteFromMeal={handleSaveFavoriteFromMeal}
                onNavigate={setActiveTab}
              />
            )}

            {activeTab === "scan" && (
              <ScanView
                selectedDate={selectedDate}
                configStatus={configStatus}
                onConfigUpdated={setConfigStatus}
                targets={targets}
                consumed={consumed}
                onAddLogs={handleAddLogs}
                onSaveCustomFood={handleSaveCustomFood}
                onGoToLog={() => setActiveTab("log")}
              />
            )}

            {activeTab === "log" && (
              <FastLogView
                selectedDate={selectedDate}
                dietPreference={state.profile.dietPreference}
                customFoods={state.customFoods}
                recents={recents}
                favoriteMeals={state.favoriteMeals}
                onAddLogs={handleAddLogs}
                onQuickLogRecent={handleQuickLogRecent}
                onQuickLogFavorite={handleQuickLogFavorite}
                onDeleteFavorite={handleDeleteFavorite}
                onOpenCustomFoodModal={() => setCustomFoodOpen(true)}
              />
            )}

            {activeTab === "suggestions" && (
              <SuggestionsView
                selectedDate={selectedDate}
                hasGeminiKey={Boolean(configStatus?.hasApiKey)}
                onAddLogs={handleAddLogs}
              />
            )}

            {activeTab === "progress" && (
              <ProgressView
                profile={state.profile}
                targets={targets}
                logs={state.logs}
                weightHistory={state.weightHistory}
                waterMl={waterMl}
                todayDate={todayDate}
                streaks={streaks}
                reminders={reminders}
                onUpdateReminders={handleUpdateReminders}
                onTestReminder={handleTestReminder}
                onLogWeight={handleLogWeight}
                onAdjustWater={handleAdjustWater}
                onOpenOnboarding={() => setShowOnboarding(true)}
              />
            )}
          </>
        )}
      </main>

      <footer className="medical-footer">{MEDICAL_DISCLAIMER}</footer>

      {!showOnboarding && (
        <nav className="mobile-nav" aria-label="Mobile bottom navigation">
          <button
            type="button"
            className={activeTab === "home" ? "active" : ""}
            onClick={() => setActiveTab("home")}
          >
            <Home size={18} />
            <span>Home</span>
          </button>
          <button
            type="button"
            className={activeTab === "scan" ? "active" : ""}
            onClick={() => setActiveTab("scan")}
          >
            <Camera size={18} />
            <span>Scan</span>
          </button>
          <button
            type="button"
            className={activeTab === "log" ? "active" : ""}
            onClick={() => setActiveTab("log")}
          >
            <PlusCircle size={18} />
            <span>Log</span>
          </button>
          <button
            type="button"
            className={activeTab === "suggestions" ? "active" : ""}
            onClick={() => setActiveTab("suggestions")}
          >
            <Sparkles size={18} />
            <span>Ideas</span>
          </button>
          <button
            type="button"
            className={activeTab === "progress" ? "active" : ""}
            onClick={() => setActiveTab("progress")}
          >
            <BarChart3 size={18} />
            <span>Progress</span>
          </button>
        </nav>
      )}

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        configStatus={configStatus}
        onConfigUpdated={setConfigStatus}
        appState={state}
        onStateReplaced={setState}
      />

      <CustomFoodModal
        open={customFoodOpen}
        onClose={() => setCustomFoodOpen(false)}
        onSaveCustomFood={handleSaveCustomFood}
      />
    </div>
  );
}

export default App;
