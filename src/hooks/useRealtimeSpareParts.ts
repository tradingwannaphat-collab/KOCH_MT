import { useState, useEffect, useCallback, useRef } from 'react';
import { SparePartItemMaster, StockTransaction } from '../types/sparePart';
import { initialSpareParts, initialStockTransactions } from '../data/initialSpareParts';
import { safeApiCall } from '../utils/apiClient';
import { savePersistentCache, loadSyncCache, loadAsyncCache } from '../utils/clientStorage';
import { DATA_MIGRATION_VER, sanitizeSpareParts, sanitizeStockTransactions } from '../utils/periodConfig';

const CACHE_KEY_PARTS = 'koch_spare_parts_cache_v2';
const CACHE_KEY_TX = 'koch_stock_tx_cache_v2';
const SP_MIGRATION_KEY = 'koch_sp_migration_ver';

function hasSpMigrationChanged(): boolean {
  try {
    return localStorage.getItem(SP_MIGRATION_KEY) !== DATA_MIGRATION_VER;
  } catch {
    return false;
  }
}

export function useRealtimeSpareParts() {
  const needsMigrationRef = useRef<boolean>(hasSpMigrationChanged());

  const [spareParts, setSpareParts] = useState<SparePartItemMaster[]>(() => {
    if (!needsMigrationRef.current) {
      const cached = loadSyncCache<SparePartItemMaster[]>(CACHE_KEY_PARTS);
      // Preserve intentionally empty array [] when user deleted all items
      if (Array.isArray(cached)) return sanitizeSpareParts(cached, initialSpareParts);
    }
    return initialSpareParts;
  });

  const [transactions, setTransactions] = useState<StockTransaction[]>(() => {
    if (!needsMigrationRef.current) {
      const cached = loadSyncCache<StockTransaction[]>(CACHE_KEY_TX);
      if (Array.isArray(cached)) return sanitizeStockTransactions(cached, initialStockTransactions);
    }
    return initialStockTransactions;
  });

  const [loading, setLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [storageMode, setStorageMode] = useState<'redis' | 'server' | 'local'>('local');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const hasHydratedRef = useRef(false);
  const hasLocalMutationRef = useRef(false);
  const hasBackendSyncedRef = useRef(false);
  const isStaticHostRef = useRef(false);
  const isServerlessModeRef = useRef(false);
  const lastLocalMutationAtRef = useRef<number>(0);
  const pendingMutationsRef = useRef<number>(0);

  // Hydrate from IndexedDB on mount BEFORE any auto-write is allowed (prevents large photo payloads in IDB from being overwritten by defaults)
  useEffect(() => {
    let active = true;
    const hydrateFromIdb = async () => {
      if (needsMigrationRef.current) {
        hasHydratedRef.current = true;
        return;
      }
      const [storedParts, storedTx] = await Promise.all([
        loadAsyncCache<SparePartItemMaster[]>(CACHE_KEY_PARTS),
        loadAsyncCache<StockTransaction[]>(CACHE_KEY_TX)
      ]);
      if (!active) return;
      if (Array.isArray(storedParts) && !hasLocalMutationRef.current && !hasBackendSyncedRef.current) {
        setSpareParts(sanitizeSpareParts(storedParts, initialSpareParts));
      }
      if (Array.isArray(storedTx) && !hasLocalMutationRef.current && !hasBackendSyncedRef.current) {
        setTransactions(sanitizeStockTransactions(storedTx, initialStockTransactions));
      }
      hasHydratedRef.current = true;
    };
    hydrateFromIdb();
    return () => {
      active = false;
    };
  }, []);

  // Check backend storage type (Vercel Redis vs Express Server vs Local Browser)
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

  // Fetch spare parts from server (Vercel Redis or Express)
  const fetchSpareParts = useCallback(async (silent = false) => {
    // Never overwrite state while user has an in-flight create/update/delete mutation
    if (silent && (pendingMutationsRef.current > 0 || Date.now() - lastLocalMutationAtRef.current < 4000)) {
      return;
    }

    try {
      if (!silent) setLoading(true);
      const apiRes = await safeApiCall<{ spareParts?: SparePartItemMaster[]; transactions?: StockTransaction[] }>(
        '/api/spare-parts'
      );
      if (apiRes.ok && apiRes.data) {
        hasBackendSyncedRef.current = true;
        isStaticHostRef.current = false;
        setIsConnected(true);

        if (pendingMutationsRef.current === 0 && Date.now() - lastLocalMutationAtRef.current >= 2500) {
          if (Array.isArray(apiRes.data.spareParts)) {
            const cleanedParts = sanitizeSpareParts(apiRes.data.spareParts, initialSpareParts);
            setSpareParts(cleanedParts);
            savePersistentCache(CACHE_KEY_PARTS, cleanedParts, true);
          }
          if (Array.isArray(apiRes.data.transactions)) {
            const cleanedTx = sanitizeStockTransactions(apiRes.data.transactions, initialStockTransactions);
            setTransactions(cleanedTx);
            savePersistentCache(CACHE_KEY_TX, cleanedTx, true);
          }
        }
        setLastSyncedAt(new Date().toISOString());
        if (needsMigrationRef.current) {
          needsMigrationRef.current = false;
          try {
            localStorage.setItem(SP_MIGRATION_KEY, DATA_MIGRATION_VER);
          } catch {}
        }
      } else if (!apiRes.ok) {
        // Offline / static host fallback: clear migration flag & hydrate from IndexedDB so user edits are NEVER discarded!
        isStaticHostRef.current = true;
        setStorageMode('local');
        if (needsMigrationRef.current) {
          needsMigrationRef.current = false;
          try {
            localStorage.setItem(SP_MIGRATION_KEY, DATA_MIGRATION_VER);
          } catch {}
          const [storedParts, storedTx] = await Promise.all([
            loadAsyncCache<SparePartItemMaster[]>(CACHE_KEY_PARTS),
            loadAsyncCache<StockTransaction[]>(CACHE_KEY_TX)
          ]);
          if (Array.isArray(storedParts) && !hasLocalMutationRef.current) {
            setSpareParts(sanitizeSpareParts(storedParts, initialSpareParts));
          }
          if (Array.isArray(storedTx) && !hasLocalMutationRef.current) {
            setTransactions(sanitizeStockTransactions(storedTx, initialStockTransactions));
          }
        }
      }
    } catch (err) {
      console.warn('Could not fetch spare parts from server, using cached data', err);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  // Live Sync: Auto-reconnecting SSE (Express) + periodic polling (Vercel Redis & Express) + focus/visibility sync
  useEffect(() => {
    fetchSpareParts(false);

    let es: EventSource | null = null;
    let retryTimeout: ReturnType<typeof setTimeout> | null = null;
    let pollInterval: ReturnType<typeof setInterval> | null = null;
    let disposed = false;

    const connectSSE = () => {
      if (disposed || isStaticHostRef.current || isServerlessModeRef.current) return;
      try {
        es?.close();
        es = new EventSource('/api/events');

        es.onopen = () => {
          isStaticHostRef.current = false;
          setIsConnected(true);
        };

        es.addEventListener('connected', (event: MessageEvent) => {
          isStaticHostRef.current = false;
          setIsConnected(true);
          try {
            const payload = JSON.parse(event.data);
            if (payload?.mode === 'serverless-redis') {
              // On Vercel Serverless, SSE closes cleanly after handshake; live sync runs via fast Redis API polling
              isServerlessModeRef.current = true;
              setStorageMode('redis');
              es?.close();
            }
          } catch {}
        });

        es.addEventListener('spare_part_created', (event: MessageEvent) => {
          try {
            const item: SparePartItemMaster = JSON.parse(event.data);
            setSpareParts((prev) => {
              const idx = prev.findIndex((p) => p.id === item.id);
              const next = idx !== -1 ? prev.map((p) => (p.id === item.id ? item : p)) : [item, ...prev];
              savePersistentCache(CACHE_KEY_PARTS, next, true);
              return next;
            });
            setLastSyncedAt(new Date().toISOString());
          } catch {}
        });

        es.addEventListener('spare_part_updated', (event: MessageEvent) => {
          try {
            const updated: SparePartItemMaster = JSON.parse(event.data);
            setSpareParts((prev) => {
              const next = prev.map((p) => (p.id === updated.id ? updated : p));
              savePersistentCache(CACHE_KEY_PARTS, next, true);
              return next;
            });
            setLastSyncedAt(new Date().toISOString());
          } catch {}
        });

        es.addEventListener('spare_part_deleted', (event: MessageEvent) => {
          try {
            const { id } = JSON.parse(event.data);
            setSpareParts((prev) => {
              const next = prev.filter((p) => p.id !== id);
              savePersistentCache(CACHE_KEY_PARTS, next, true);
              return next;
            });
            setLastSyncedAt(new Date().toISOString());
          } catch {}
        });

        es.addEventListener('spare_part_stock_adjusted', (event: MessageEvent) => {
          try {
            const { sparePart, transaction } = JSON.parse(event.data);
            if (sparePart) {
              setSpareParts((prev) => {
                const next = prev.map((p) => (p.id === sparePart.id ? sparePart : p));
                savePersistentCache(CACHE_KEY_PARTS, next, true);
                return next;
              });
            }
            if (transaction) {
              setTransactions((prev) => {
                if (prev.some((t) => t.id === transaction.id)) return prev;
                const next = [transaction, ...prev];
                savePersistentCache(CACHE_KEY_TX, next, true);
                return next;
              });
            }
            setLastSyncedAt(new Date().toISOString());
          } catch {}
        });

        es.addEventListener('data_reset', (event: MessageEvent) => {
          try {
            const data = JSON.parse(event.data);
            if (Array.isArray(data.spareParts)) {
              const cleanedParts = sanitizeSpareParts(data.spareParts, initialSpareParts);
              setSpareParts(cleanedParts);
              savePersistentCache(CACHE_KEY_PARTS, cleanedParts, true);
            }
            if (Array.isArray(data.stockTransactions)) {
              const cleanedTx = sanitizeStockTransactions(data.stockTransactions, initialStockTransactions);
              setTransactions(cleanedTx);
              savePersistentCache(CACHE_KEY_TX, cleanedTx, true);
            }
            setLastSyncedAt(new Date().toISOString());
          } catch {}
        });

        es.onerror = () => {
          es?.close();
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
        fetchSpareParts(true);
      }
    }, 8000);

    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'visible' && !isStaticHostRef.current) {
        fetchSpareParts(true);
      }
    };

    const handleRestored = () => {
      fetchSpareParts(false);
    };

    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);
    window.addEventListener('koch_data_restored', handleRestored);

    return () => {
      disposed = true;
      if (retryTimeout) clearTimeout(retryTimeout);
      if (pollInterval) clearInterval(pollInterval);
      es?.close();
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
      window.removeEventListener('koch_data_restored', handleRestored);
    };
  }, [fetchSpareParts]);

  // Actions — every mutation immediately saves to IndexedDB + localStorage AND syncs to Redis/Server
  const createSparePart = async (partData: Partial<SparePartItemMaster>) => {
    pendingMutationsRef.current += 1;
    try {
      setIsSaving(true);
      hasLocalMutationRef.current = true;
      lastLocalMutationAtRef.current = Date.now();
      const now = new Date();
      const stock = partData.stockQty ?? 0;
      const min = partData.minStock ?? 1;
      const status: 'in_stock' | 'low_stock' | 'out_of_stock' =
        stock <= 0 ? 'out_of_stock' : stock <= min ? 'low_stock' : 'in_stock';
      const clientId = partData.id || `sp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      const newPart: SparePartItemMaster = {
        partNo: partData.partNo || `SP-${Date.now()}`,
        name: partData.name || 'อะไหล่ใหม่',
        spec: partData.spec || '-',
        category: partData.category || 'consumable',
        categoryLabel: partData.categoryLabel || 'วัสดุสิ้นเปลือง',
        compatibleMachines: partData.compatibleMachines || ['all'],
        compatibleMachineNames: partData.compatibleMachineNames || 'ทุกเครื่องจักร',
        stockQty: stock,
        minStock: min,
        unit: partData.unit || 'ชิ้น',
        location: partData.location || 'A-01',
        unitPrice: partData.unitPrice || 0,
        supplier: partData.supplier || '',
        leadTimeDays: partData.leadTimeDays || 3,
        status,
        notes: partData.notes || '',
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        ...partData,
        id: clientId
      };

      setSpareParts((prev) => {
        const next = [newPart, ...prev.filter((p) => p.id !== clientId)];
        savePersistentCache(CACHE_KEY_PARTS, next, true);
        return next;
      });

      const apiRes = await safeApiCall<{ success: boolean; sparePart?: SparePartItemMaster }>('/api/spare-parts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...partData, id: clientId })
      });

      if (apiRes.ok && apiRes.data?.success && apiRes.data.sparePart) {
        const serverPart = apiRes.data.sparePart;
        setSpareParts((prev) => {
          const filtered = prev.filter((p) => p.id !== clientId && p.id !== serverPart.id);
          const next = [serverPart, ...filtered];
          savePersistentCache(CACHE_KEY_PARTS, next, true);
          return next;
        });
        setIsConnected(true);
        setLastSyncedAt(new Date().toISOString());
        return { success: true, sparePart: serverPart };
      }

      return { success: true, sparePart: newPart };
    } catch {
      return { success: false };
    } finally {
      pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      lastLocalMutationAtRef.current = Date.now();
      setIsSaving(false);
    }
  };

  const updateSparePart = async (id: string, updates: Partial<SparePartItemMaster>) => {
    pendingMutationsRef.current += 1;
    try {
      setIsSaving(true);
      hasLocalMutationRef.current = true;
      lastLocalMutationAtRef.current = Date.now();
      setSpareParts((prev) => {
        const next = prev.map((p) => (p.id === id ? { ...p, ...updates, updatedAt: new Date().toISOString() } : p));
        savePersistentCache(CACHE_KEY_PARTS, next, true);
        return next;
      });

      const apiRes = await safeApiCall<{ success: boolean; sparePart?: SparePartItemMaster }>(`/api/spare-parts/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates)
      });

      if (apiRes.ok && apiRes.data?.success && apiRes.data.sparePart) {
        setSpareParts((prev) => {
          const next = prev.map((p) => (p.id === id ? apiRes.data!.sparePart! : p));
          savePersistentCache(CACHE_KEY_PARTS, next, true);
          return next;
        });
        setIsConnected(true);
        setLastSyncedAt(new Date().toISOString());
        return { success: true, sparePart: apiRes.data.sparePart };
      }

      const current = spareParts.find((p) => p.id === id);
      return { success: true, sparePart: current };
    } catch {
      return { success: false };
    } finally {
      pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      lastLocalMutationAtRef.current = Date.now();
      setIsSaving(false);
    }
  };

  const deleteSparePart = async (id: string) => {
    pendingMutationsRef.current += 1;
    try {
      setIsSaving(true);
      hasLocalMutationRef.current = true;
      lastLocalMutationAtRef.current = Date.now();
      setSpareParts((prev) => {
        const next = prev.filter((p) => p.id !== id);
        savePersistentCache(CACHE_KEY_PARTS, next, true);
        return next;
      });

      const apiRes = await safeApiCall(`/api/spare-parts/${id}`, { method: 'DELETE' });
      if (apiRes.ok) {
        setIsConnected(true);
        setLastSyncedAt(new Date().toISOString());
      }
      return { success: true };
    } catch {
      return { success: false };
    } finally {
      pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      lastLocalMutationAtRef.current = Date.now();
      setIsSaving(false);
    }
  };

  const adjustStock = async (
    id: string,
    payload: {
      type: 'in' | 'out' | 'adjust';
      quantity: number;
      operator?: string;
      referenceTicketNo?: string;
      machineCode?: string;
      notes?: string;
    }
  ) => {
    pendingMutationsRef.current += 1;
    try {
      setIsSaving(true);
      hasLocalMutationRef.current = true;
      lastLocalMutationAtRef.current = Date.now();
      const part = spareParts.find((p) => p.id === id);
      let newStock = part ? part.stockQty : 0;
      if (payload.type === 'in') newStock += payload.quantity;
      else if (payload.type === 'out') newStock = Math.max(0, newStock - payload.quantity);
      else if (payload.type === 'adjust') newStock = payload.quantity;

      const now = new Date();
      const newStatus: 'in_stock' | 'low_stock' | 'out_of_stock' =
        newStock <= 0 ? 'out_of_stock' : newStock <= (part?.minStock ?? 1) ? 'low_stock' : 'in_stock';

      const newTx: StockTransaction = {
        id: `tx-local-${Date.now()}`,
        sparePartId: id,
        partNo: part?.partNo || '',
        partName: part?.name || '',
        type: payload.type,
        quantity: payload.quantity,
        balanceAfter: newStock,
        date: now.toISOString().split('T')[0],
        time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
        operator: payload.operator || 'เจ้าหน้าที่คลัง',
        referenceTicketNo: payload.referenceTicketNo,
        machineCode: payload.machineCode,
        notes: payload.notes
      };

      setSpareParts((prev) => {
        const next = prev.map((p) => {
          if (p.id !== id) return p;
          return { ...p, stockQty: newStock, status: newStatus, updatedAt: now.toISOString() };
        });
        savePersistentCache(CACHE_KEY_PARTS, next, true);
        return next;
      });

      setTransactions((prev) => {
        const next = [newTx, ...prev];
        savePersistentCache(CACHE_KEY_TX, next, true);
        return next;
      });

      const apiRes = await safeApiCall<{ success: boolean; sparePart?: SparePartItemMaster; transaction?: StockTransaction }>(
        `/api/spare-parts/${id}/stock`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }
      );

      if (apiRes.ok && apiRes.data?.success) {
        if (apiRes.data.sparePart) {
          setSpareParts((prev) => {
            const next = prev.map((p) => (p.id === id ? apiRes.data!.sparePart! : p));
            savePersistentCache(CACHE_KEY_PARTS, next, true);
            return next;
          });
        }
        if (apiRes.data.transaction) {
          const serverTx = apiRes.data.transaction;
          setTransactions((prev) => {
            const withoutTempAndDup = prev.filter((t) => t.id !== newTx.id && t.id !== serverTx.id);
            const next = [serverTx, ...withoutTempAndDup];
            savePersistentCache(CACHE_KEY_TX, next, true);
            return next;
          });
        }
        setIsConnected(true);
        setLastSyncedAt(new Date().toISOString());
      }
      return { success: true };
    } catch {
      return { success: false };
    } finally {
      pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
      lastLocalMutationAtRef.current = Date.now();
      setIsSaving(false);
    }
  };

  const syncNow = useCallback(() => fetchSpareParts(false), [fetchSpareParts]);

  return {
    spareParts,
    transactions,
    loading,
    isSaving,
    isConnected,
    storageMode,
    lastSyncedAt,
    createSparePart,
    updateSparePart,
    deleteSparePart,
    adjustStock,
    syncNow,
    refetch: syncNow
  };
}
