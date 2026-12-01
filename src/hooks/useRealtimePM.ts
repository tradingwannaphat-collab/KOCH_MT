import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { MachineAnnualPMPlan, PMMonthRecord, AnnualPMStats } from '../types/pm';
import { initialAnnualPMPlans, generateInitialAnnualPMPlans } from '../data/initialPMPlans';
import { safeApiCall } from '../utils/apiClient';
import { savePersistentCache, loadSyncCache, loadAsyncCache } from '../utils/clientStorage';
import { clampYearToStart, sanitizePMPlans } from '../utils/periodConfig';

const CACHE_KEY_PREFIX = 'koch_pm_plans_';

export function useRealtimePM(initialYear: number = 2026) {
  const safeInitialYear = clampYearToStart(initialYear);
  const [selectedYear, setSelectedYearState] = useState<number>(safeInitialYear);
  const setSelectedYear = useCallback((year: number) => {
    setSelectedYearState(clampYearToStart(year));
  }, []);
  const [pmPlans, setPmPlans] = useState<MachineAnnualPMPlan[]>(() => {
    const cached = loadSyncCache<MachineAnnualPMPlan[]>(`${CACHE_KEY_PREFIX}${safeInitialYear}`);
    if (Array.isArray(cached) && cached.length > 0) {
      return sanitizePMPlans(cached, safeInitialYear === 2026 ? initialAnnualPMPlans : undefined);
    }
    return safeInitialYear === 2026 ? initialAnnualPMPlans : generateInitialAnnualPMPlans(safeInitialYear);
  });
  const [loading, setLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedYearRef = useRef(selectedYear);
  selectedYearRef.current = selectedYear;
  const pmPlansRef = useRef(pmPlans);
  pmPlansRef.current = pmPlans;

  const fetchPlans = useCallback(async (rawYear: number) => {
    const year = clampYearToStart(rawYear);
    try {
      setLoading(true);
      setError(null);

      const seedForYear = year === 2026 ? initialAnnualPMPlans : undefined;
      const cached = await loadAsyncCache<MachineAnnualPMPlan[]>(`${CACHE_KEY_PREFIX}${year}`);
      const cleanedCached = Array.isArray(cached) ? sanitizePMPlans(cached, seedForYear) : [];
      if (cleanedCached.length > 0 && selectedYearRef.current === year) {
        setPmPlans(cleanedCached);
        savePersistentCache(`${CACHE_KEY_PREFIX}${year}`, cleanedCached, true);
      }

      // โหลดจากเซิร์ฟเวอร์ (Redis) แล้วเอาไปทับรายเครื่อง
      const apiRes = await safeApiCall<{ success: boolean; pmPlans?: MachineAnnualPMPlan[] }>(
        `/api/pm-plans?year=${year}`
      );
      if (apiRes.ok && apiRes.data?.success && Array.isArray(apiRes.data.pmPlans)) {
        const serverPlans = sanitizePMPlans(apiRes.data.pmPlans, seedForYear);
        if (serverPlans.length > 0) {
          const base =
            cleanedCached.length > 0
              ? cleanedCached
              : year === 2026
              ? initialAnnualPMPlans
              : generateInitialAnnualPMPlans(year);
          const serverMap = new Map(serverPlans.map((p) => [p.id, p]));
          const merged = base.map((p) => serverMap.get(p.id) ?? p);
          serverPlans.forEach((p) => {
            if (!base.some((b) => b.id === p.id)) merged.push(p);
          });
          savePersistentCache(`${CACHE_KEY_PREFIX}${year}`, merged, true);
          if (selectedYearRef.current === year) {
            setPmPlans(merged);
          }
          return;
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
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPlans(selectedYear);
  }, [selectedYear, fetchPlans]);

  useEffect(() => {
    let eventSource: EventSource | null = null;
    try {
      eventSource = new EventSource('/api/events');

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
          }
        } catch (e) {}
      });

      eventSource.addEventListener('data_reset', (event: MessageEvent) => {
        try {
          const data = JSON.parse(event.data);
          if (Array.isArray(data.pmPlans)) {
            const forYear = sanitizePMPlans(data.pmPlans).filter((p: any) => p.year === selectedYearRef.current);
            if (forYear.length > 0) {
              setPmPlans(forYear);
              savePersistentCache(`${CACHE_KEY_PREFIX}${selectedYearRef.current}`, forYear, true);
            }
          }
        } catch (e) {}
      });

      eventSource.onerror = () => {
        eventSource?.close();
      };
    } catch (e) {}

    return () => {
      eventSource?.close();
    };
  }, [selectedYear]);

  // บันทึกแผนทั้งชุดของเครื่องนั้นไปที่เซิร์ฟเวอร์
  const pushPlanToServer = async (plan: MachineAnnualPMPlan) => {
    const apiRes = await safeApiCall<{ success: boolean; plan?: MachineAnnualPMPlan }>(
      `/api/pm-plans/${plan.id}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(plan)
      }
    );
    if (!apiRes.ok || !apiRes.data?.success) {
      console.warn('[KOCH PM] บันทึกขึ้นเซิร์ฟเวอร์ไม่สำเร็จ status =', apiRes.status);
    }
    return apiRes.ok && !!apiRes.data?.success;
  };

  const applyPlanLocally = (updatedPlan: MachineAnnualPMPlan) => {
    setPmPlans((prev) => {
      const next = prev.map((p) => (p.id === updatedPlan.id ? updatedPlan : p));
      savePersistentCache(`${CACHE_KEY_PREFIX}${updatedPlan.year}`, next, true);
      return next;
    });
  };

  const recordActualPM = useCallback(async (planId: string, month: number, payload: Partial<PMMonthRecord>) => {
    try {
      setIsSaving(true);
      const current = pmPlansRef.current.find((p) => p.id === planId);
      if (!current) return { success: false };

      const existing = current.months[month] || {
        month,
        monthLabel: `เดือน ${month}`,
        isPlanned: true,
        status: 'completed'
      };
      const updatedPlan: MachineAnnualPMPlan = {
        ...current,
        months: {
          ...current.months,
          [month]: { ...existing, ...payload, month } as PMMonthRecord
        },
        updatedAt: new Date().toISOString()
      };

      applyPlanLocally(updatedPlan);
      const saved = await pushPlanToServer(updatedPlan);
      return { success: true, saved, plan: updatedPlan };
    } catch (err: any) {
      console.error('[KOCH PM] Error recording actual PM:', err);
      return { success: false };
    } finally {
      setIsSaving(false);
    }
  }, []);

  const updatePlan = useCallback(async (planId: string, updates: Partial<MachineAnnualPMPlan>) => {
    try {
      setIsSaving(true);
      const current = pmPlansRef.current.find((p) => p.id === planId);
      if (!current) return { success: false };

      const updatedPlan: MachineAnnualPMPlan = {
        ...current,
        ...updates,
        updatedAt: new Date().toISOString()
      };

      applyPlanLocally(updatedPlan);
      const saved = await pushPlanToServer(updatedPlan);
      return { success: true, saved, plan: updatedPlan };
    } catch (err: any) {
      return { success: false };
    } finally {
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
        if (rec && rec.isPlanned) {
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
    const onTimeRate =
      totalCompleted + totalDelayed > 0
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

  return {
    selectedYear,
    setSelectedYear,
    pmPlans,
    loading,
    isSaving,
    error,
    stats,
    recordActualPM,
    updatePlan,
    refetch: () => fetchPlans(selectedYear)
  };
}
