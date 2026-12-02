import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { MachineAnnualPMPlan, PMMonthRecord, AnnualPMStats } from '../types/pm';
import { initialAnnualPMPlans, generateInitialAnnualPMPlans } from '../data/initialPMPlans';
import { safeApiCall } from '../utils/apiClient';
import { savePersistentCache, loadSyncCache, loadAsyncCache } from '../utils/clientStorage';
import { DATA_MIGRATION_VER, clampYearToStart, sanitizePMPlans } from '../utils/periodConfig';

const CACHE_KEY_PREFIX = 'koch_pm_plans_';
const PM_MIGRATION_KEY = 'koch_pm_migration_ver';

function hasPmMigrationChanged(): boolean {
  try {
    return localStorage.getItem(PM_MIGRATION_KEY) !== DATA_MIGRATION_VER;
  } catch {
    return false;
  }
}

export function useRealtimePM(initialYear: number = 2026) {
  const safeInitialYear = clampYearToStart(initialYear);
  const needsMigrationRef = useRef<boolean>(hasPmMigrationChanged());

  const [selectedYear, setSelectedYearState] = useState<number>(safeInitialYear);
  const setSelectedYear = useCallback((year: number) => {
    setSelectedYearState(clampYearToStart(year));
  }, []);

  const [pmPlans, setPmPlans] = useState<MachineAnnualPMPlan[]>(() => {
    if (!needsMigrationRef.current) {
      const cached = loadSyncCache<MachineAnnualPMPlan[]>(`${CACHE_KEY_PREFIX}${safeInitialYear}`);
      if (Array.isArray(cached) && cached.length > 0) {
        return sanitizePMPlans(cached);
      }
    }
    return safeInitialYear === 2026 ? initialAnnualPMPlans : generateInitialAnnualPMPlans(safeInitialYear);
  });

  const [loading, setLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [storageMode, setStorageMode] = useState<'redis' | 'server' | 'local'>('local');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectedYearRef = useRef(selectedYear);
  selectedYearRef.current = selectedYear;
  const pmPlansRef = useRef(pmPlans);
  pmPlansRef.current = pmPlans;
  const isStaticHostRef = useRef(false);
  const isServerlessModeRef = useRef(false);
  const lastLocalMutationAtRef = useRef<number>(0);
  const pendingMutationsRef = useRef<number>(0);

  // Detect Redis vs Express storage mode
  useEffect(() => {
    safeApiCall<{ success?: boolean; storage?: string; connected?: boolean }>('/api/health').then((res) => {
      if (res.ok && res.data?.success) {
        if (res.data.storage === 'redis') {
          setStorageMode('redis');
          setIsConnected(Boolean(res.data.connected));
        } else if (res.data.storage === 'server') {
          setStorageMode('server');
          setIsConnected(true);
        }
      }
    });
  }, []);

  // Fetch plans from backend (Vercel Redis or Express) or IndexedDB/localStorage for the selected year
  const fetchPlans = useCallback(async (rawYear: number, silent = false) => {
    const year = clampYearToStart(rawYear);
    if (silent && (pendingMutationsRef.current > 0 || Date.now() - lastLocalMutationAtRef.current < 4000)) {
      return;
    }

    try {
      if (!silent) setLoading(true);
      setError(null);

      let cleanedCached: MachineAnnualPMPlan[] = [];
      if (!needsMigrationRef.current) {
        const cached = await loadAsyncCache<MachineAnnualPMPlan[]>(`${CACHE_KEY_PREFIX}${year}`);
        cleanedCached = Array.isArray(cached) ? sanitizePMPlans(cached) : [];
        if (cleanedCached.length > 0 && selectedYearRef.current === year && !silent) {
          setPmPlans(cleanedCached);
        }
      }

      const apiRes = await safeApiCall<{ success: boolean; pmPlans?: MachineAnnualPMPlan[] }>(
        `/api/pm-plans?year=${year}`
      );
      if (apiRes.ok && apiRes.data?.success && Array.isArray(apiRes.data.pmPlans) && apiRes.data.pmPlans.length > 0) {
        isStaticHostRef.current = false;
        setIsConnected(true);
        const cleanedApi = sanitizePMPlans(apiRes.data.pmPlans);
        if (pendingMutationsRef.current === 0 && Date.now() - lastLocalMutationAtRef.current >= 2500) {
          savePersistentCache(`${CACHE_KEY_PREFIX}${year}`, cleanedApi, true);
          if (selectedYearRef.current === year) {
            setPmPlans(cleanedApi);
          }
        }
        setLastSyncedAt(new Date().toISOString());
        if (needsMigrationRef.current) {
          needsMigrationRef.current = false;
          try {
            localStorage.setItem(PM_MIGRATION_KEY, DATA_MIGRATION_VER);
          } catch {}
        }
        return;
      } else if (!apiRes.ok) {
        isStaticHostRef.current = true;
        setStorageMode('local');
        if (needsMigrationRef.current) {
          needsMigrationRef.current = false;
          try {
            localStorage.setItem(PM_MIGRATION_KEY, DATA_MIGRATION_VER);
          } catch {}
          const fallbackCached = await loadAsyncCache<MachineAnnualPMPlan[]>(`${CACHE_KEY_PREFIX}${year}`);
          const cleanedFallback = Array.isArray(fallbackCached) ? sanitizePMPlans(fallbackCached) : [];
          if (cleanedFallback.length > 0 && selectedYearRef.current === year) {
            setPmPlans(cleanedFallback);
            return;
          }
        }
      }

      if (cleanedCached.length > 0) {
        return;
      }

      const generated = year === 2026 ? initialAnnualPMPlans : generateInitialAnnualPMPlans(year);
      savePersistentCache(`${CACHE_KEY_PREFIX}${year}`, generated, true);
      if (selectedYearRef.current === year) {
        setPmPlans(generated);
      }
    } catch (err: any) {
      console.warn('[KOCH PM] Error fetching plans from API:', err);
      setError(err?.message || 'ไม่สามารถซิงค์ข้อมูลแผน PM ได้');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPlans(selectedYear);
  }, [selectedYear, fetchPlans]);

  // Live Sync: Auto-reconnecting SSE + periodic Redis/server sync + tab focus/visibility sync
  useEffect(() => {
    let eventSource: EventSource | null = null;
    let retryTimeout: ReturnType<typeof setTimeout> | null = null;
    let pollInterval: ReturnType<typeof setInterval> | null = null;
    let disposed = false;

    const connectSSE = () => {
      if (disposed || isStaticHostRef.current || isServerlessModeRef.current) return;
      try {
        eventSource?.close();
        eventSource = new EventSource('/api/events');

        eventSource.onopen = () => {
          isStaticHostRef.current = false;
          setIsConnected(true);
        };

        eventSource.addEventListener('connected', (event: MessageEvent) => {
          isStaticHostRef.current = false;
          setIsConnected(true);
          try {
            const payload = JSON.parse(event.data);
            if (payload?.mode === 'serverless-redis') {
              isServerlessModeRef.current = true;
              setStorageMode('redis');
              eventSource?.close();
            }
          } catch {}
        });

        eventSource.addEventListener('pm_plan_updated', (event: MessageEvent) => {
          try {
            const parsedPlan: MachineAnnualPMPlan = JSON.parse(event.data);
            const [updatedPlan] = sanitizePMPlans([parsedPlan]);
            if (updatedPlan && updatedPlan.year === selectedYearRef.current) {
              setPmPlans((prev) => {
                const index = prev.findIndex((p) => p.id === updatedPlan.id);
                const clone = index === -1 ? [...prev, updatedPlan] : [...prev];
                if (index !== -1) clone[index] = updatedPlan;
                savePersistentCache(`${CACHE_KEY_PREFIX}${updatedPlan.year}`, clone, true);
                return clone;
              });
              setLastSyncedAt(new Date().toISOString());
            }
          } catch {}
        });

        eventSource.addEventListener('data_reset', (event: MessageEvent) => {
          try {
            const data = JSON.parse(event.data);
            if (Array.isArray(data.pmPlans)) {
              const forYear = sanitizePMPlans(data.pmPlans).filter(
                (p: MachineAnnualPMPlan) => p.year === selectedYearRef.current
              );
              if (forYear.length > 0) {
                setPmPlans(forYear);
                savePersistentCache(`${CACHE_KEY_PREFIX}${selectedYearRef.current}`, forYear, true);
                setLastSyncedAt(new Date().toISOString());
              }
            }
          } catch {}
        });

        eventSource.onerror = () => {
          eventSource?.close();
          if (isServerlessModeRef.current) return;
          setIsConnected(false);
          if (!disposed && !isStaticHostRef.current) {
            retryTimeout = setTimeout(connectSSE, 3500);
          }
        };
      } catch {}
    };

    connectSSE();

    pollInterval = setInterval(() => {
      if (!isStaticHostRef.current && document.visibilityState === 'visible') {
        fetchPlans(selectedYearRef.current, true);
      }
    }, 8000);

    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'visible' && !isStaticHostRef.current) {
        fetchPlans(selectedYearRef.current, true);
      }
    };

    const handleRestored = () => {
      fetchPlans(selectedYearRef.current, false);
    };

    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);
    window.addEventListener('koch_data_restored', handleRestored);

    return () => {
      disposed = true;
      if (retryTimeout) clearTimeout(retryTimeout);
      if (pollInterval) clearInterval(pollInterval);
      eventSource?.close();
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
      window.removeEventListener('koch_data_restored', handleRestored);
    };
  }, [fetchPlans]);

  // Record actual execution (Act.) or plan adjustment for a specific machine and month
  const recordActualPM = useCallback(async (planId: string, month: number, payload: Partial<PMMonthRecord>) => {
    pendingMutationsRef.current += 1;
    try {
      setIsSaving(true);
      setError(null);
      lastLocalMutationAtRef.current = Date.now();
      let optimisticUpdatedPlan: MachineAnnualPMPlan | undefined;

      setPmPlans((prev) => {
        const next = prev.map((plan) => {
          if (plan.id === planId) {
            const existing = plan.months[month] || { month, monthLabel: `เดือน ${month}`, isPlanned: true, status: 'completed' };
            const nextIsPlanned = payload.isPlanned !== undefined ? payload.isPlanned : existing.isPlanned;
            const nextStatus = !nextIsPlanned ? 'unplanned' : (payload.status || existing.status);
            const updatedMonth: PMMonthRecord = {
              ...existing,
              ...payload,
              isPlanned: nextIsPlanned,
              status: nextStatus,
              month
            };
            if (nextStatus === 'unplanned' || nextStatus === 'planned') {
              delete updatedMonth.actualDate;
            }
            optimisticUpdatedPlan = {
              ...plan,
              months: {
                ...plan.months,
                [month]: updatedMonth
              },
              updatedAt: new Date().toISOString()
            };
            return optimisticUpdatedPlan;
          }
          return plan;
        });

        const yearToSave = optimisticUpdatedPlan?.year || next[0]?.year || selectedYearRef.current;
        savePersistentCache(`${CACHE_KEY_PREFIX}${yearToSave}`, next, true);
        return next;
      });

      const apiRes = await safeApiCall<{ success: boolean; plan?: MachineAnnualPMPlan }>(
        `/api/pm-plans/${planId}/record-actual`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            month,
            ...payload
          })
        }
      );

      if (apiRes.ok && apiRes.data?.success && apiRes.data.plan) {
        const [serverPlan] = sanitizePMPlans([apiRes.data.plan]);
        if (serverPlan) {
          setPmPlans((prev) => {
            const next = prev.map((p) => (p.id === serverPlan.id ? serverPlan : p));
            savePersistentCache(`${CACHE_KEY_PREFIX}${serverPlan.year}`, next, true);
            return next;
          });
          setIsConnected(true);
          setLastSyncedAt(new Date().toISOString());
          return { success: true, plan: serverPlan };
        }
      }

      return { success: true, plan: optimisticUpdatedPlan || pmPlansRef.current.find((p) => p.id === planId) };
    } catch (err: any) {
      console.error('[KOCH PM] Error recording actual PM:', err);
      setError(err?.message || 'บันทึกแผน PM ไม่สำเร็จ');
      return { success: false };
    } finally {
      pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      lastLocalMutationAtRef.current = Date.now();
      setIsSaving(false);
    }
  }, []);

  // Update a full plan or month details
  const updatePlan = useCallback(async (planId: string, updates: Partial<MachineAnnualPMPlan>) => {
    pendingMutationsRef.current += 1;
    try {
      setIsSaving(true);
      setError(null);
      lastLocalMutationAtRef.current = Date.now();
      let optimisticPlan: MachineAnnualPMPlan | undefined;

      setPmPlans((prev) => {
        const next = prev.map((p) => {
          if (p.id === planId) {
            optimisticPlan = { ...p, ...updates, updatedAt: new Date().toISOString() };
            return optimisticPlan;
          }
          return p;
        });
        const yearToSave = optimisticPlan?.year || next[0]?.year || selectedYearRef.current;
        savePersistentCache(`${CACHE_KEY_PREFIX}${yearToSave}`, next, true);
        return next;
      });

      const apiRes = await safeApiCall<{ success: boolean; plan?: MachineAnnualPMPlan }>(
        `/api/pm-plans/${planId}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updates)
        }
      );

      if (apiRes.ok && apiRes.data?.success && apiRes.data.plan) {
        const [serverPlan] = sanitizePMPlans([apiRes.data.plan]);
        if (serverPlan) {
          setPmPlans((prev) => {
            const next = prev.map((p) => (p.id === planId ? serverPlan : p));
            savePersistentCache(`${CACHE_KEY_PREFIX}${serverPlan.year}`, next, true);
            return next;
          });
          setIsConnected(true);
          setLastSyncedAt(new Date().toISOString());
          return { success: true, plan: serverPlan };
        }
      }
      return { success: true, plan: optimisticPlan };
    } catch (err: any) {
      setError(err?.message || 'อัปเดตแผน PM ไม่สำเร็จ');
      return { success: false };
    } finally {
      pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      lastLocalMutationAtRef.current = Date.now();
      setIsSaving(false);
    }
  }, []);

  const stats: AnnualPMStats = useMemo(() => {
    let totalPlanned = 0;
    let totalCompleted = 0;
    let totalDelayed = 0;
    let totalInProgress = 0;
    let totalUpcoming = 0;
    let totalDowntimeHours = 0;

    pmPlans.forEach((plan) => {
      for (let m = 1; m <= 12; m++) {
        const rec = plan.months[m];
        if (rec && rec.isPlanned && rec.status !== 'unplanned') {
          totalPlanned++;
          if (rec.status === 'completed') {
            totalCompleted++;
            if (rec.durationHours) totalDowntimeHours += rec.durationHours;
          } else if (rec.status === 'delayed') {
            totalDelayed++;
            if (rec.durationHours) totalDowntimeHours += rec.durationHours;
          } else if (rec.status === 'in_progress') {
            totalInProgress++;
          } else {
            totalUpcoming++;
          }
        }
      }
    });

    const achievementRate = totalPlanned > 0 ? Math.round((totalCompleted / totalPlanned) * 1000) / 10 : 0;
    const onTimeRate = totalCompleted + totalDelayed > 0
      ? Math.round((totalCompleted / (totalCompleted + totalDelayed)) * 1000) / 10
      : 100;

    return {
      totalMachines: pmPlans.length,
      totalPlanned,
      totalCompleted,
      totalDelayed,
      totalInProgress,
      totalUpcoming,
      achievementRate,
      onTimeRate,
      totalDowntimeHours: Math.round(totalDowntimeHours * 10) / 10
    };
  }, [pmPlans]);

  const syncNow = useCallback(() => fetchPlans(selectedYearRef.current, false), [fetchPlans]);

  return {
    selectedYear,
    setSelectedYear,
    pmPlans,
    loading,
    isSaving,
    isConnected,
    storageMode,
    lastSyncedAt,
    error,
    stats,
    recordActualPM,
    updatePlan,
    syncNow,
    refetch: syncNow
  };
}
