import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { MachineMonthlyCheckSheet, InspectionResult, DayCheckRecord } from '../types/inspection';
import { MachineAnnualPMPlan } from '../types/pm';
import { MachineAsset } from '../types/ticket';
import { initialMachines } from '../data/initialMachines';
import { generateInitialCheckSheets, createEmptyMonthSheet } from '../data/initialInspections';
import { safeApiCall } from '../utils/apiClient';
import { savePersistentCache, loadSyncCache, loadAsyncCache } from '../utils/clientStorage';
import {
  DATA_START_MONTH_STR,
  DATA_MIGRATION_VER,
  DEFAULT_INSPECTOR_NAME,
  DEFAULT_SUPERVISOR_NAME,
  clampMonthStrToStart,
  getDefaultInspectionMonth,
  sanitizeInspectionSheets
} from '../utils/periodConfig';

const CACHE_KEY_SHEETS = 'koch_inspection_sheets_cache_v2';
const CACHE_KEY_SELECTED_MONTH = 'koch_inspections_selected_month';
const CACHE_KEY_SELECTED_MACHINE = 'koch_inspections_selected_machine';
const CACHE_KEY_PERIOD_VER = 'koch_data_start_period_ver';

function hasInspectionMigrationChanged(): boolean {
  try {
    return localStorage.getItem(CACHE_KEY_PERIOD_VER) !== DATA_MIGRATION_VER;
  } catch {
    return false;
  }
}

function buildSheetForMachineMonth(
  existingSheets: MachineMonthlyCheckSheet[],
  machineId: string,
  month: string,
  machines?: MachineAsset[]
): MachineMonthlyCheckSheet {
  const matchedMachine = machines?.find((m) => m.id === machineId);
  const newSheet = createEmptyMonthSheet(machineId, month, matchedMachine);
  // Inherit any customized checklist items from an existing sheet for the same machine
  const referenceSheet = existingSheets.find((s) => s.machineId === machineId && Array.isArray(s.items) && s.items.length > 0);
  if (referenceSheet) {
    newSheet.items = JSON.parse(JSON.stringify(referenceSheet.items));
    const freshDays: Record<number, DayCheckRecord> = {};
    for (let d = 1; d <= 31; d++) {
      const results: Record<number, InspectionResult> = {};
      for (const it of newSheet.items) {
        results[it.no] = null;
      }
      freshDays[d] = {
        day: d,
        results,
        ticketNos: {},
        inspectorName: '',
        supervisorName: '',
        notes: ''
      };
    }
    newSheet.days = freshDays;
  }
  return newSheet;
}

function mergeSheetsById(
  current: MachineMonthlyCheckSheet[],
  incoming: MachineMonthlyCheckSheet[]
): MachineMonthlyCheckSheet[] {
  const map = new Map<string, MachineMonthlyCheckSheet>();
  for (const s of current) {
    map.set(s.id, s);
  }
  for (const s of incoming) {
    const existing = map.get(s.id);
    if (!existing) {
      map.set(s.id, s);
    } else {
      const existingTime = existing.updatedAt ? Date.parse(existing.updatedAt) : 0;
      const incomingTime = s.updatedAt ? Date.parse(s.updatedAt) : 0;
      if (incomingTime >= existingTime) {
        map.set(s.id, s);
      }
    }
  }
  return Array.from(map.values());
}

export function useRealtimeInspections(
  pmPlans?: MachineAnnualPMPlan[],
  machines?: MachineAsset[]
) {
  const needsMigrationRef = useRef<boolean>(hasInspectionMigrationChanged());
  const pmPlansRef = useRef<MachineAnnualPMPlan[] | undefined>(pmPlans);
  pmPlansRef.current = pmPlans;
  const machinesRef = useRef<MachineAsset[] | undefined>(machines);
  machinesRef.current = machines;

  const [sheets, setSheets] = useState<MachineMonthlyCheckSheet[]>(() => {
    const seed = generateInitialCheckSheets();
    if (needsMigrationRef.current) {
      return seed;
    }
    const cached = loadSyncCache<MachineMonthlyCheckSheet[]>(CACHE_KEY_SHEETS);
    const cleaned = Array.isArray(cached) ? sanitizeInspectionSheets(cached, seed, pmPlans) : [];
    if (cleaned.length > 0) return cleaned;
    return seed;
  });

  const [selectedMachineId, setSelectedMachineIdState] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(CACHE_KEY_SELECTED_MACHINE);
      if (saved) return saved;
    } catch {}
    return initialMachines[0]?.id || 'm-01';
  });

  const [selectedMonth, setSelectedMonthState] = useState<string>(() => {
    try {
      if (needsMigrationRef.current) {
        localStorage.setItem(CACHE_KEY_SELECTED_MONTH, DATA_START_MONTH_STR);
        return DATA_START_MONTH_STR;
      }
      const saved = localStorage.getItem(CACHE_KEY_SELECTED_MONTH);
      if (saved && /^\d{4}-\d{2}$/.test(saved)) return clampMonthStrToStart(saved);
    } catch {}
    return getDefaultInspectionMonth();
  });

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const hasHydratedRef = useRef(false);
  const hasLocalMutationRef = useRef(false);
  const hasBackendSyncedRef = useRef(false);
  const lastLocalMutationAtRef = useRef<number>(0);
  const isStaticHostRef = useRef(false);
  const isServerlessModeRef = useRef(false);

  const setSelectedMachineId = useCallback((id: string) => {
    setSelectedMachineIdState(id);
    try {
      localStorage.setItem(CACHE_KEY_SELECTED_MACHINE, id);
    } catch {}
  }, []);

  const setSelectedMonth = useCallback((month: string) => {
    const safeMonth = clampMonthStrToStart(month);
    setSelectedMonthState(safeMonth);
    try {
      localStorage.setItem(CACHE_KEY_SELECTED_MONTH, safeMonth);
    } catch {}
  }, []);

  // Hydrate from IndexedDB on initial mount (skipped when migration version bumped so server's fresh Backup 3 data wins)
  useEffect(() => {
    if (needsMigrationRef.current) {
      hasHydratedRef.current = true;
      return;
    }
    let active = true;
    loadAsyncCache<MachineMonthlyCheckSheet[]>(CACHE_KEY_SHEETS).then((stored) => {
      if (!active) return;
      const seed = generateInitialCheckSheets();
      const cleaned = Array.isArray(stored) ? sanitizeInspectionSheets(stored, seed, pmPlansRef.current) : [];
      if (cleaned.length > 0 && !hasLocalMutationRef.current && !hasBackendSyncedRef.current) {
        setSheets((prev) => sanitizeInspectionSheets(mergeSheetsById(prev, cleaned), seed, pmPlansRef.current));
      }
      hasHydratedRef.current = true;
    });
    return () => {
      active = false;
    };
  }, []);

  // Re-sanitize existing sheets if PM plan changes (ensures machines removed from PM plan have no stale inspections)
  useEffect(() => {
    if (!Array.isArray(pmPlans) || pmPlans.length === 0) return;
    setSheets((prev) => sanitizeInspectionSheets(prev, undefined, pmPlans));
  }, [pmPlans]);

  // Persist sheets to IndexedDB + localStorage only after hydration completes
  useEffect(() => {
    if (!hasHydratedRef.current) return;
    if (sheets && sheets.length > 0) {
      savePersistentCache(CACHE_KEY_SHEETS, sheets, true);
    }
  }, [sheets]);

  // Ensure a sheet exists in state whenever user selects a new machine or month
  useEffect(() => {
    const safeMonth = clampMonthStrToStart(selectedMonth);
    setSheets((prev) => {
      const exists = prev.some((s) => s.machineId === selectedMachineId && s.month === safeMonth);
      if (exists) return prev;
      const created = buildSheetForMachineMonth(prev, selectedMachineId, safeMonth, machinesRef.current);
      const next = [...prev, created];
      if (hasHydratedRef.current) {
        savePersistentCache(CACHE_KEY_SHEETS, next, true);
      }
      return next;
    });
  }, [selectedMachineId, selectedMonth]);

  const fetchInspections = useCallback(async (month: string = selectedMonth) => {
    const safeMonth = clampMonthStrToStart(month);
    try {
      const apiRes = await safeApiCall<{ success: boolean; inspections?: MachineMonthlyCheckSheet[] }>(
        `/api/inspections?month=${encodeURIComponent(safeMonth)}`
      );
      if (apiRes.ok && apiRes.data?.inspections && apiRes.data.inspections.length > 0) {
        hasBackendSyncedRef.current = true;
        isStaticHostRef.current = false;
        const cleanedIncoming = sanitizeInspectionSheets(apiRes.data.inspections, undefined, pmPlansRef.current);
        if (cleanedIncoming.length > 0) {
          setSheets((prev) => {
            if (needsMigrationRef.current) {
              // Replace matching month sheets directly with freshly migrated server data
              const otherMonths = prev.filter((s) => s.month !== safeMonth);
              const next = [...otherMonths, ...cleanedIncoming];
              savePersistentCache(CACHE_KEY_SHEETS, next, true);
              return next;
            }
            const merged = sanitizeInspectionSheets(mergeSheetsById(prev, cleanedIncoming), undefined, pmPlansRef.current);
            savePersistentCache(CACHE_KEY_SHEETS, merged, true);
            return merged;
          });
        }
        if (needsMigrationRef.current) {
          needsMigrationRef.current = false;
          try {
            localStorage.setItem(CACHE_KEY_PERIOD_VER, DATA_MIGRATION_VER);
          } catch {}
        }
      } else if (!apiRes.ok) {
        isStaticHostRef.current = true;
        if (needsMigrationRef.current) {
          needsMigrationRef.current = false;
          try {
            localStorage.setItem(CACHE_KEY_PERIOD_VER, DATA_MIGRATION_VER);
          } catch {}
          const stored = await loadAsyncCache<MachineMonthlyCheckSheet[]>(CACHE_KEY_SHEETS);
          const seed = generateInitialCheckSheets();
          const cleaned = Array.isArray(stored) ? sanitizeInspectionSheets(stored, seed, pmPlansRef.current) : [];
          if (cleaned.length > 0 && !hasLocalMutationRef.current) {
            setSheets((prev) => sanitizeInspectionSheets(mergeSheetsById(prev, cleaned), seed, pmPlansRef.current));
          }
        }
      }
    } catch (err) {
      console.warn('Failed to fetch inspections:', err);
    } finally {
      setLoading(false);
    }
  }, [selectedMonth]);

  useEffect(() => {
    fetchInspections(selectedMonth);

    let es: EventSource | null = null;
    let retryTimeout: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const connectSSE = () => {
      if (disposed || isStaticHostRef.current || isServerlessModeRef.current) return;
      try {
        es?.close();
        es = new EventSource('/api/events');

        es.addEventListener('connected', (event: MessageEvent) => {
          try {
            const payload = JSON.parse(event.data || '{}');
            if (payload?.mode === 'serverless-redis') {
              isServerlessModeRef.current = true;
              es?.close();
            }
          } catch {}
        });

        es.addEventListener('inspection_updated', (event: MessageEvent) => {
          try {
            if (Date.now() - lastLocalMutationAtRef.current < 1500) {
              return;
            }
            const updatedSheet: MachineMonthlyCheckSheet = JSON.parse(event.data);
            setSheets((prev) => {
              const index = prev.findIndex((s) => s.id === updatedSheet.id);
              if (index >= 0) {
                const existingTime = prev[index].updatedAt ? Date.parse(prev[index].updatedAt!) : 0;
                const incomingTime = updatedSheet.updatedAt ? Date.parse(updatedSheet.updatedAt) : 0;
                if (incomingTime < existingTime) return prev;
                const next = [...prev];
                next[index] = updatedSheet;
                return next;
              }
              return [...prev, updatedSheet];
            });
          } catch (e) {
            console.error('Error handling inspection_updated', e);
          }
        });

        es.addEventListener('inspection_created', (event: MessageEvent) => {
          try {
            const newSheet: MachineMonthlyCheckSheet = JSON.parse(event.data);
            setSheets((prev) => {
              if (prev.some((s) => s.id === newSheet.id)) return prev;
              return [...prev, newSheet];
            });
          } catch (e) {
            console.error('Error handling inspection_created', e);
          }
        });

        es.addEventListener('inspection_items_updated', (event: MessageEvent) => {
          try {
            const { machineId, items } = JSON.parse(event.data);
            setSheets((prev) =>
              prev.map((s) => (s.machineId === machineId ? { ...s, items } : s))
            );
          } catch (e) {
            console.error('Error handling inspection_items_updated', e);
          }
        });

        es.addEventListener('data_reset', (event: MessageEvent) => {
          try {
            const data = JSON.parse(event.data);
            if (data.inspections) {
              const cleaned = sanitizeInspectionSheets(data.inspections, undefined, data.pmPlans || pmPlansRef.current);
              const finalSheets = cleaned.length > 0 ? cleaned : generateInitialCheckSheets();
              setSheets(finalSheets);
              savePersistentCache(CACHE_KEY_SHEETS, finalSheets, true);
            }
          } catch (e) {
            console.error('Error handling data_reset for inspections', e);
          }
        });

        es.onerror = () => {
          es?.close();
          if (!disposed && !isStaticHostRef.current && !isServerlessModeRef.current) {
            retryTimeout = setTimeout(connectSSE, 3500);
          }
        };
      } catch {}
    };

    connectSSE();

    const handleRestored = () => fetchInspections(selectedMonth);
    window.addEventListener('koch_data_restored', handleRestored);

    return () => {
      disposed = true;
      if (retryTimeout) clearTimeout(retryTimeout);
      es?.close();
      window.removeEventListener('koch_data_restored', handleRestored);
    };
  }, [fetchInspections, selectedMonth]);

  // Current active sheet strictly matching selected machine AND selected month
  const currentSheet = useMemo(() => {
    const exact = sheets.find(
      (s) => s.machineId === selectedMachineId && s.month === selectedMonth
    );
    if (exact) return exact;
    return buildSheetForMachineMonth(sheets, selectedMachineId, selectedMonth, machines);
  }, [sheets, selectedMachineId, selectedMonth, machines]);

  // Save an entire day inspection (from Quick Today modal)
  const saveDayCheck = async (
    machineId: string,
    month: string,
    day: number,
    results: Record<number, InspectionResult>,
    inspectorName: string = '',
    supervisorName: string = '',
    notes: string = ''
  ) => {
    try {
      setSaving(true);
      hasLocalMutationRef.current = true;
      lastLocalMutationAtRef.current = Date.now();

      setSheets((prev) => {
        const exists = prev.some((s) => s.machineId === machineId && s.month === month);
        const workingList = exists
          ? prev
          : [...prev, buildSheetForMachineMonth(prev, machineId, month, machinesRef.current)];

        const next = workingList.map((sheet) => {
          if (sheet.machineId === machineId && sheet.month === month) {
            const days = { ...sheet.days };
            const existingDay = days[day] || { day, results: {} };
            days[day] = {
              ...existingDay,
              day,
              results: { ...(existingDay.results || {}), ...results },
              ticketNos: existingDay.ticketNos || {},
              inspectorName: inspectorName !== undefined ? inspectorName : (existingDay.inspectorName || ''),
              supervisorName: supervisorName !== undefined ? supervisorName : (existingDay.supervisorName || ''),
              notes: notes !== undefined ? notes : (existingDay.notes || ''),
              updatedAt: new Date().toISOString()
            };
            return { ...sheet, days, updatedAt: new Date().toISOString() };
          }
          return sheet;
        });

        savePersistentCache(CACHE_KEY_SHEETS, next, true);
        return next;
      });

      await safeApiCall('/api/inspections/save-day', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          machineId,
          month,
          day,
          results,
          inspectorName,
          supervisorName,
          notes
        })
      });

      return true;
    } catch (err) {
      console.error('Failed to save day check:', err);
      return true;
    } finally {
      setSaving(false);
    }
  };

  // Quick toggle single cell
  const toggleCell = async (
    machineId: string,
    month: string,
    day: number,
    itemNo: number,
    currentStatus: InspectionResult
  ) => {
    hasLocalMutationRef.current = true;
    lastLocalMutationAtRef.current = Date.now();

    let nextStatus: InspectionResult = 'pass';
    if (currentStatus === 'pass') nextStatus = 'abnormal';
    else if (currentStatus === 'abnormal') nextStatus = 'off';
    else if (currentStatus === 'off') nextStatus = null;
    else nextStatus = 'pass';

    setSheets((prev) => {
      const exists = prev.some((s) => s.machineId === machineId && s.month === month);
      const workingList = exists
        ? prev
        : [...prev, buildSheetForMachineMonth(prev, machineId, month, machinesRef.current)];

      const next = workingList.map((sheet) => {
        if (sheet.machineId === machineId && sheet.month === month) {
          const days = { ...sheet.days };
          const dayRec = days[day] || { day, results: {}, ticketNos: {}, inspectorName: '', supervisorName: '', notes: '' };
          const stampedInspector =
            nextStatus === 'off'
              ? (dayRec.inspectorName || '-')
              : nextStatus === null
                ? dayRec.inspectorName
                : (dayRec.inspectorName && dayRec.inspectorName !== '-' ? dayRec.inspectorName : DEFAULT_INSPECTOR_NAME);
          const stampedSupervisor =
            nextStatus === 'off'
              ? (dayRec.supervisorName || '-')
              : nextStatus === null
                ? dayRec.supervisorName
                : (dayRec.supervisorName && dayRec.supervisorName !== '-' ? dayRec.supervisorName : DEFAULT_SUPERVISOR_NAME);
          days[day] = {
            ...dayRec,
            inspectorName: stampedInspector,
            supervisorName: stampedSupervisor,
            results: {
              ...dayRec.results,
              [itemNo]: nextStatus
            },
            updatedAt: new Date().toISOString()
          };
          return { ...sheet, days, updatedAt: new Date().toISOString() };
        }
        return sheet;
      });

      savePersistentCache(CACHE_KEY_SHEETS, next, true);
      return next;
    });

    try {
      await safeApiCall('/api/inspections/toggle-cell', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          machineId,
          month,
          day,
          itemNo,
          status: nextStatus
        })
      });
      return true;
    } catch {
      return true;
    }
  };

  // Update remarks and approver info
  const updateSheetDetails = async (
    sheetId: string,
    remarks: string,
    approverName: string,
    approvedDate: string
  ) => {
    try {
      hasLocalMutationRef.current = true;
      lastLocalMutationAtRef.current = Date.now();
      setSheets((prev) => {
        const exists = prev.some((s) => s.id === sheetId);
        const workingList = exists
          ? prev
          : [...prev, buildSheetForMachineMonth(prev, selectedMachineId, selectedMonth, machinesRef.current)];

        const next = workingList.map((s) =>
          (s.id === sheetId || (s.machineId === selectedMachineId && s.month === selectedMonth))
            ? { ...s, remarks, approverName, approvedDate, updatedAt: new Date().toISOString() }
            : s
        );
        savePersistentCache(CACHE_KEY_SHEETS, next, true);
        return next;
      });

      await safeApiCall(`/api/inspections/${sheetId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ remarks, approverName, approvedDate })
      });
      return true;
    } catch {
      return true;
    }
  };

  // Update customized checklist items for a machine
  const updateMachineItems = async (machineId: string, month: string, items: any[]) => {
    try {
      setSaving(true);
      hasLocalMutationRef.current = true;
      lastLocalMutationAtRef.current = Date.now();

      setSheets((prev) => {
        const exists = prev.some((s) => s.machineId === machineId && s.month === month);
        const workingList = exists
          ? prev
          : [...prev, buildSheetForMachineMonth(prev, machineId, month, machinesRef.current)];

        const next = workingList.map((s) =>
          s.machineId === machineId
            ? { ...s, items, updatedAt: new Date().toISOString() }
            : s
        );
        savePersistentCache(CACHE_KEY_SHEETS, next, true);
        return next;
      });

      await safeApiCall('/api/inspections/update-items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ machineId, month, items })
      });
      return true;
    } catch {
      return true;
    } finally {
      setSaving(false);
    }
  };

  return {
    sheets,
    currentSheet,
    selectedMachineId,
    setSelectedMachineId,
    selectedMonth,
    setSelectedMonth,
    loading,
    saving,
    fetchInspections,
    saveDayCheck,
    toggleCell,
    updateSheetDetails,
    updateMachineItems
  };
}
