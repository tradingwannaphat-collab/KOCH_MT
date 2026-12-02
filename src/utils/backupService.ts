import { initialMachines } from '../data/initialMachines';
import { initialTickets } from '../data/initialTickets';
import { generateInitialCheckSheets } from '../data/initialInspections';
import { initialBOMItems } from '../data/initialBOM';
import { initialSpareParts, initialStockTransactions } from '../data/initialSpareParts';
import { generateInitialAnnualPMPlans } from '../data/initialPMPlans';
import { initialPdmReadings } from '../data/initialPdmReadings';
import { loadAsyncCache, savePersistentCache } from './clientStorage';
import {
  sanitizeTickets,
  sanitizeInspectionSheets,
  sanitizeBOMItems,
  sanitizeSpareParts,
  sanitizeStockTransactions,
  sanitizePMPlans,
  sanitizePdmReadings
} from './periodConfig';

export const CACHE_KEYS = {
  TICKETS: 'koch_tickets_cache_v2',
  MACHINES: 'koch_machines_cache_v2',
  INSPECTIONS: 'koch_inspection_sheets_cache_v2',
  BOM: 'koch_bom_items_cache_v2',
  SPARE_PARTS: 'koch_spare_parts_cache_v2',
  STOCK_TX: 'koch_stock_tx_cache_v2',
  PM_2026: 'koch_pm_plans_2026',
  PM_2027: 'koch_pm_plans_2027',
  PDM_READINGS: 'koch_pdm_readings_cache_v1'
};

async function safeGetFromPersistentStorage<T>(key: string, fallback: T): Promise<T> {
  try {
    const stored = await loadAsyncCache<T>(key);
    if (Array.isArray(stored) && stored.length > 0) return stored as unknown as T;
    if (stored && typeof stored === 'object') return stored as unknown as T;
  } catch (e) {
    console.warn(`[KOCH Backup] Failed reading ${key} from clientStorage`, e);
  }
  return fallback;
}

/**
 * Download a complete JSON backup of the factory database.
 * Works seamlessly with backend if available, or directly from IndexedDB/localStorage/defaults on static hosts like Vercel.
 */
export async function downloadFullSystemBackup(): Promise<{ success: boolean; filename: string }> {
  let backupData: any = null;

  // 1. Attempt to fetch from backend API if active
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2500);
    const res = await fetch('/api/backup-data', { signal: controller.signal });
    clearTimeout(timeoutId);

    const contentType = res.headers.get('content-type');
    if (res.ok && contentType && contentType.includes('application/json')) {
      const json = await res.json();
      if (json && (Array.isArray(json.machines) || Array.isArray(json.tickets))) {
        backupData = json;
      }
    }
  } catch (err) {
    // Backend API not reachable or static host (Vercel)
  }

  // 2. If backend didn't supply data, construct from IndexedDB + localStorage + master initial dataset
  if (!backupData) {
    const [tickets, machines, inspections, bomItems, spareParts, stockTransactions, pm2026, pm2027, pdmReadings] =
      await Promise.all([
        safeGetFromPersistentStorage(CACHE_KEYS.TICKETS, initialTickets),
        safeGetFromPersistentStorage(CACHE_KEYS.MACHINES, initialMachines),
        safeGetFromPersistentStorage(CACHE_KEYS.INSPECTIONS, generateInitialCheckSheets()),
        safeGetFromPersistentStorage(CACHE_KEYS.BOM, initialBOMItems),
        safeGetFromPersistentStorage(CACHE_KEYS.SPARE_PARTS, initialSpareParts),
        safeGetFromPersistentStorage(CACHE_KEYS.STOCK_TX, initialStockTransactions),
        safeGetFromPersistentStorage(CACHE_KEYS.PM_2026, generateInitialAnnualPMPlans(2026)),
        safeGetFromPersistentStorage(CACHE_KEYS.PM_2027, generateInitialAnnualPMPlans(2027)),
        safeGetFromPersistentStorage(CACHE_KEYS.PDM_READINGS, initialPdmReadings)
      ]);

    const pmPlans = [...pm2026, ...pm27Safe(pm2027)];

    backupData = {
      success: true,
      exportedAt: new Date().toISOString(),
      factory: 'KOCH Packaging (บางแสน BS)',
      generator: 'KOCH Smart Maintenance Client Standalone',
      tickets,
      machines,
      inspections,
      bomItems,
      spareParts,
      stockTransactions,
      pmPlans,
      pdmReadings
    };
  }

  // 3. Trigger browser file download
  const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const now = new Date();
  const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const filename = `koch_factory_backup_${dateStr}.json`;
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  return { success: true, filename };
}

function pm27Safe<T>(list: T[]): T[] {
  return Array.isArray(list) ? list : [];
}

/**
 * Restore complete factory database from JSON backup file.
 * Restores to IndexedDB + localStorage immediately (awaiting completion before caller reloads) and syncs with backend if reachable.
 */
export async function restoreFullSystemBackup(jsonText: string): Promise<{ success: boolean; message?: string }> {
  let parsed: any;
  try {
    parsed = JSON.parse(jsonText);
  } catch (e) {
    return { success: false, message: 'ไฟล์ข้อมูลไม่ใช่รูปแบบ JSON ที่ถูกต้อง' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { success: false, message: 'ข้อมูลในไฟล์ว่างเปล่าหรือไม่ถูกต้อง' };
  }

  // 1. Store into IndexedDB + localStorage (sanitized to start from 19 Oct 2026 onwards & follow Annual PM plan)
  let cleanedPMForInspections: any[] | undefined = undefined;
  try {
    const tasks: Promise<void>[] = [];
    if (Array.isArray(parsed.pmPlans) && parsed.pmPlans.length > 0) {
      const cleanedPM = sanitizePMPlans(parsed.pmPlans);
      cleanedPMForInspections = cleanedPM;
      const p26 = cleanedPM.filter((p: any) => p.year === 2026);
      const p27 = cleanedPM.filter((p: any) => p.year === 2027);
      if (p26.length > 0) tasks.push(savePersistentCache(CACHE_KEYS.PM_2026, p26, true));
      if (p27.length > 0) tasks.push(savePersistentCache(CACHE_KEYS.PM_2027, p27, true));
    }
    if (Array.isArray(parsed.tickets) && parsed.tickets.length > 0) {
      tasks.push(savePersistentCache(CACHE_KEYS.TICKETS, sanitizeTickets(parsed.tickets, initialTickets), true));
    }
    if (Array.isArray(parsed.machines) && parsed.machines.length > 0) {
      tasks.push(savePersistentCache(CACHE_KEYS.MACHINES, parsed.machines, true));
    }
    if (Array.isArray(parsed.inspections) && parsed.inspections.length > 0) {
      const cleanedInsp = sanitizeInspectionSheets(parsed.inspections, undefined, cleanedPMForInspections);
      tasks.push(
        savePersistentCache(
          CACHE_KEYS.INSPECTIONS,
          cleanedInsp.length > 0 ? cleanedInsp : generateInitialCheckSheets(),
          true
        )
      );
    }
    if (Array.isArray(parsed.bomItems) && parsed.bomItems.length > 0) {
      tasks.push(savePersistentCache(CACHE_KEYS.BOM, sanitizeBOMItems(parsed.bomItems, initialBOMItems), true));
    }
    if (Array.isArray(parsed.spareParts)) {
      tasks.push(savePersistentCache(CACHE_KEYS.SPARE_PARTS, sanitizeSpareParts(parsed.spareParts, initialSpareParts), true));
    }
    if (Array.isArray(parsed.stockTransactions)) {
      tasks.push(
        savePersistentCache(
          CACHE_KEYS.STOCK_TX,
          sanitizeStockTransactions(parsed.stockTransactions, initialStockTransactions),
          true
        )
      );
    }
    if (Array.isArray(parsed.pdmReadings) && parsed.pdmReadings.length > 0) {
      tasks.push(
        savePersistentCache(CACHE_KEYS.PDM_READINGS, sanitizePdmReadings(parsed.pdmReadings, initialPdmReadings), true)
      );
    }
    await Promise.all(tasks);
  } catch (e) {
    console.error('[KOCH Backup] Error writing to persistent storage', e);
  }

  // 2. Sync with backend API (Vercel Redis or Express) using chunked per-collection requests
  //    so large photo backups (>4.5MB Vercel Hobby limit) NEVER hit 413 Payload Too Large!
  try {
    const postCollection = async (collection: string, items: any[]) => {
      const MAX_CHUNK_BYTES = 1_400_000;
      const chunks: any[][] = [];
      let currentChunk: any[] = [];
      let currentBytes = 0;

      for (const item of items) {
        const size = JSON.stringify(item).length;
        if (currentChunk.length > 0 && currentBytes + size > MAX_CHUNK_BYTES) {
          chunks.push(currentChunk);
          currentChunk = [item];
          currentBytes = size;
        } else {
          currentChunk.push(item);
          currentBytes += size;
        }
      }
      if (currentChunk.length > 0 || items.length === 0) {
        chunks.push(currentChunk);
      }

      for (let i = 0; i < chunks.length; i++) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 15000);
        try {
          await fetch('/api/restore-collection', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              collection,
              mode: i === 0 ? 'replace' : 'append',
              data: chunks[i]
            }),
            signal: controller.signal
          });
        } finally {
          clearTimeout(timeoutId);
        }
      }
    };

    // Order matters: pmPlans before inspections so inspection sanitization has latest PM plan
    if (Array.isArray(parsed.pmPlans) && parsed.pmPlans.length > 0) {
      await postCollection('pmPlans', parsed.pmPlans);
    }
    if (Array.isArray(parsed.machines) && parsed.machines.length > 0) {
      await postCollection('machines', parsed.machines);
    }
    if (Array.isArray(parsed.tickets)) {
      await postCollection('tickets', parsed.tickets);
    }
    if (Array.isArray(parsed.spareParts)) {
      await postCollection('spareParts', parsed.spareParts);
    }
    if (Array.isArray(parsed.stockTransactions)) {
      await postCollection('stockTransactions', parsed.stockTransactions);
    }
    if (Array.isArray(parsed.bomItems)) {
      await postCollection('bomItems', parsed.bomItems);
    }
    if (Array.isArray(parsed.pdmReadings)) {
      await postCollection('pdmReadings', parsed.pdmReadings);
    }
    if (Array.isArray(parsed.inspections) && parsed.inspections.length > 0) {
      await postCollection('inspections', parsed.inspections);
    }
  } catch (e) {
    console.warn('[KOCH Backup] Backend restore skipped or timed out:', e);
  }

  // 3. Broadcast custom event
  try {
    window.dispatchEvent(new CustomEvent('koch_data_restored', { detail: parsed }));
  } catch (e) {}

  return { success: true };
}
