import type { MachineMonthlyCheckSheet } from '../types/inspection';
import type { MachineAnnualPMPlan } from '../types/pm';
import type { MaintenanceTicket } from '../types/ticket';
import type { ConditionReading } from '../types/pdm';
import type { SparePartItemMaster, StockTransaction } from '../types/sparePart';
import type { MachineBOMItem } from '../types/bom';

/**
 * จุดเริ่มต้นการเก็บข้อมูลของระบบ KOCH Smart Maintenance:
 * เริ่มต้นตั้งแต่เดือน ตุลาคม พ.ศ. 2569 (2026-10) เป็นต้นไป
 */
export const DATA_START_YEAR = 2026;
export const DATA_START_MONTH = 10; // ตุลาคม (October)
export const DATA_START_MONTH_STR = '2026-10';
export const DATA_START_DATE_STR = '2026-10-01';
export const DATA_START_LABEL_TH = 'ต.ค. 2569';
export const DATA_START_FULL_TH = 'ตุลาคม พ.ศ. 2569 (2026)';

const SHORT_THAI_MONTHS = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
];

export function isBeforeDataStartYearMonth(year: number, month: number): boolean {
  if (year < DATA_START_YEAR) return true;
  if (year === DATA_START_YEAR && month < DATA_START_MONTH) return true;
  return false;
}

export function isBeforeDataStartMonthStr(monthStr?: string | null): boolean {
  if (!monthStr || !/^\d{4}-\d{2}$/.test(monthStr)) return true;
  return monthStr < DATA_START_MONTH_STR;
}

export function clampMonthStrToStart(monthStr?: string | null): string {
  if (!monthStr || !/^\d{4}-\d{2}$/.test(monthStr)) return DATA_START_MONTH_STR;
  return monthStr < DATA_START_MONTH_STR ? DATA_START_MONTH_STR : monthStr;
}

export function clampYearToStart(year?: number | null): number {
  if (!year || isNaN(year) || year < DATA_START_YEAR) return DATA_START_YEAR;
  return year;
}

export function clampMonthForYear(year: number, month: number): number {
  const safeYear = clampYearToStart(year);
  if (safeYear === DATA_START_YEAR && month < DATA_START_MONTH) {
    return DATA_START_MONTH;
  }
  return Math.max(1, Math.min(12, month));
}

export function clampDateStrToStart(dateStr?: string | null): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}/.test(dateStr)) return DATA_START_DATE_STR;
  const datePart = dateStr.slice(0, 10);
  return datePart < DATA_START_DATE_STR ? DATA_START_DATE_STR : datePart;
}

export function getDefaultInspectionMonth(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return clampMonthStrToStart(`${y}-${m}`);
}

/**
 * กรองตารางตรวจเช็คประจำวันให้เหลือเฉพาะข้อมูลตั้งแต่ 2026-10 (ต.ค. 2569) เป็นต้นไป
 * และหากยังไม่มีชีทเริ่มต้นของเดือน ต.ค. 2569 ให้เติมชีทเริ่มต้นให้ครบถ้วนโดยไม่กระทบเดือนอื่น
 */
export function sanitizeInspectionSheets(
  sheets: MachineMonthlyCheckSheet[],
  seedSheets?: MachineMonthlyCheckSheet[]
): MachineMonthlyCheckSheet[] {
  const filtered = Array.isArray(sheets)
    ? sheets.filter((s) => s && typeof s.month === 'string' && s.month >= DATA_START_MONTH_STR)
    : [];

  if (Array.isArray(seedSheets) && seedSheets.length > 0) {
    const hasStartMonth = filtered.some((s) => s.month === DATA_START_MONTH_STR);
    if (!hasStartMonth) {
      const existingIds = new Set(filtered.map((s) => s.id));
      const missingSeeds = seedSheets.filter((s) => !existingIds.has(s.id));
      return [...missingSeeds, ...filtered];
    }
  }

  return filtered;
}

/**
 * ทำความสะอาดแผน PM ประจำปี:
 * - ตัดปีที่เก่ากว่า 2026 ออก
 * - สำหรับปี 2026 (2569) ล้างข้อมูลเดือน ม.ค.–ก.ย. (เดือน 1–9) เป็น unplanned โดยคงข้อมูล ต.ค.–ธ.ค. ที่ผู้ใช้บันทึกไว้ทั้งหมด
 * - หากเดือน ต.ค. 2569 เคยถูกตั้งเป็น unplanned จากเวอร์ชันก่อนและมี seedPlans ให้คืนแผนเดือน ต.ค. 2569 อัตโนมัติ
 */
export function sanitizePMPlans(
  plans: MachineAnnualPMPlan[],
  seedPlans?: MachineAnnualPMPlan[]
): MachineAnnualPMPlan[] {
  if (!Array.isArray(plans)) return [];
  const seedByMachine = new Map<string, MachineAnnualPMPlan>();
  if (Array.isArray(seedPlans)) {
    for (const sp of seedPlans) {
      if (sp) seedByMachine.set(`${sp.machineId}-${sp.year}`, sp);
    }
  }

  return plans
    .filter((p) => p && p.year >= DATA_START_YEAR)
    .map((plan) => {
      if (plan.year !== DATA_START_YEAR) return plan;
      const cleanedMonths = { ...plan.months };
      let changed = false;

      for (let m = 1; m < DATA_START_MONTH; m++) {
        const rec = cleanedMonths[m];
        if (!rec || rec.isPlanned || rec.status !== 'unplanned' || rec.actualDate) {
          cleanedMonths[m] = {
            month: m,
            monthLabel: SHORT_THAI_MONTHS[m - 1],
            isPlanned: false,
            status: 'unplanned'
          };
          changed = true;
        }
      }

      // Restore October 2026 (month 10) from seed if it was previously wiped to unplanned
      const octRec = cleanedMonths[DATA_START_MONTH];
      const seedPlan = seedByMachine.get(`${plan.machineId}-${plan.year}`);
      const seedOct = seedPlan?.months?.[DATA_START_MONTH];
      if (
        seedOct &&
        seedOct.isPlanned &&
        (!octRec || (!octRec.isPlanned && octRec.status === 'unplanned' && !octRec.actualDate))
      ) {
        cleanedMonths[DATA_START_MONTH] = seedOct;
        changed = true;
      }

      return changed ? { ...plan, months: cleanedMonths } : plan;
    });
}

/**
 * อัปเดตใบแจ้งซ่อมเดิมที่เก่ากว่า ต.ค. 2569 ให้เริ่มตั้งแต่ ต.ค. 2569 เป็นต้นไป
 * โดยคงใบแจ้งซ่อมที่ผู้ใช้สร้างตั้งแต่ ต.ค. 2569 เป็นต้นไปไว้ครบถ้วน
 */
export function sanitizeTickets(
  tickets: MaintenanceTicket[],
  seedTickets: MaintenanceTicket[]
): MaintenanceTicket[] {
  if (!Array.isArray(tickets)) return [...seedTickets];
  const seedById = new Map(seedTickets.map((t) => [t.id, t]));
  const result: MaintenanceTicket[] = [];
  const seenIds = new Set<string>();

  for (const t of tickets) {
    if (!t || !t.id) continue;
    const dateVal = (t.requestDate || '').slice(0, 10);
    if (dateVal && dateVal < DATA_START_DATE_STR) {
      const updatedSeed = seedById.get(t.id);
      if (updatedSeed && !seenIds.has(updatedSeed.id)) {
        result.push(updatedSeed);
        seenIds.add(updatedSeed.id);
      }
      // Drop pre-Oct 2026 obsolete records
      continue;
    }
    if (!seenIds.has(t.id)) {
      result.push(t);
      seenIds.add(t.id);
    }
  }

  return result.length > 0 ? result : [...seedTickets];
}

/**
 * อัปเดตข้อมูลตรวจวัดเชิงพยากรณ์ (PdM) ที่เก่ากว่า ต.ค. 2569 ให้เริ่มตั้งแต่ ต.ค. 2569 เป็นต้นไป
 */
export function sanitizePdmReadings(
  readings: ConditionReading[],
  seedReadings: ConditionReading[]
): ConditionReading[] {
  if (!Array.isArray(readings)) return [...seedReadings];
  const seedById = new Map(seedReadings.map((r) => [r.id, r]));
  const result: ConditionReading[] = [];
  const seenIds = new Set<string>();

  for (const r of readings) {
    if (!r || !r.id) continue;
    const datePart = (r.recordedAt || '').slice(0, 10);
    if (datePart && datePart < DATA_START_DATE_STR) {
      const updatedSeed = seedById.get(r.id);
      if (updatedSeed && !seenIds.has(updatedSeed.id)) {
        result.push(updatedSeed);
        seenIds.add(updatedSeed.id);
      }
      continue;
    }
    if (!seenIds.has(r.id)) {
      result.push(r);
      seenIds.add(r.id);
    }
  }

  return result.length > 0 ? result : [...seedReadings];
}

/**
 * ปรับวันที่ของสแปร์พาร์ทและประวัติรับ-เบิกให้เริ่มตั้งแต่ ต.ค. 2569 เป็นต้นไป โดยรักษาจำนวนสต๊อกและรายการที่ผู้ใช้เพิ่มไว้ครบถ้วน
 */
export function sanitizeSpareParts(
  parts: SparePartItemMaster[],
  seedParts: SparePartItemMaster[]
): SparePartItemMaster[] {
  if (!Array.isArray(parts)) return [...seedParts];
  const seedById = new Map(seedParts.map((p) => [p.id, p]));
  return parts.map((p) => {
    const seed = seedById.get(p.id);
    const nextRestock =
      p.lastRestockedDate && p.lastRestockedDate < DATA_START_DATE_STR
        ? seed?.lastRestockedDate || DATA_START_DATE_STR
        : p.lastRestockedDate;
    const nextUsed =
      p.lastUsedDate && p.lastUsedDate < DATA_START_DATE_STR
        ? seed?.lastUsedDate || DATA_START_DATE_STR
        : p.lastUsedDate;
    const nextCreated =
      p.createdAt && p.createdAt.slice(0, 10) < DATA_START_DATE_STR
        ? seed?.createdAt || '2026-10-01T00:00:00Z'
        : p.createdAt;
    const nextUpdated =
      p.updatedAt && p.updatedAt.slice(0, 10) < DATA_START_DATE_STR
        ? seed?.updatedAt || '2026-10-01T00:00:00Z'
        : p.updatedAt;

    return {
      ...p,
      lastRestockedDate: nextRestock,
      lastUsedDate: nextUsed,
      createdAt: nextCreated,
      updatedAt: nextUpdated
    };
  });
}

export function sanitizeStockTransactions(
  transactions: StockTransaction[],
  seedTransactions: StockTransaction[]
): StockTransaction[] {
  if (!Array.isArray(transactions)) return [...seedTransactions];
  const seedById = new Map(seedTransactions.map((tx) => [tx.id, tx]));
  const result: StockTransaction[] = [];
  const seenIds = new Set<string>();

  for (const tx of transactions) {
    if (!tx || !tx.id) continue;
    if (tx.date && tx.date < DATA_START_DATE_STR) {
      const updatedSeed = seedById.get(tx.id);
      if (updatedSeed && !seenIds.has(updatedSeed.id)) {
        result.push(updatedSeed);
        seenIds.add(updatedSeed.id);
      }
      continue;
    }
    if (!seenIds.has(tx.id)) {
      result.push(tx);
      seenIds.add(tx.id);
    }
  }

  return result.length > 0 ? result : [...seedTransactions];
}

/**
 * ปรับวันที่ของ BOM เครื่องจักรให้เริ่มตั้งแต่ ต.ค. 2569 เป็นต้นไป โดยรักษารายการที่ผู้ใช้เพิ่ม/แก้ไขไว้
 */
export function sanitizeBOMItems(
  items: MachineBOMItem[],
  seedItems: MachineBOMItem[]
): MachineBOMItem[] {
  if (!Array.isArray(items)) return [...seedItems];
  const seedById = new Map(seedItems.map((b) => [b.id, b]));
  return items.map((item) => {
    const seed = seedById.get(item.id);
    const hasOldDates =
      (item.lastReplacedDate && item.lastReplacedDate < DATA_START_DATE_STR) ||
      (item.nextDueDate && item.nextDueDate < DATA_START_DATE_STR) ||
      (item.createdAt && item.createdAt.slice(0, 10) < DATA_START_DATE_STR);

    if (!hasOldDates) return item;
    if (seed) {
      // Preserve any user-added logs >= 2026-10-01 while updating legacy seed dates
      const userRecentLogs = (item.changeHistory || []).filter(
        (log) => log.replacedDate >= DATA_START_DATE_STR && !seed.changeHistory.some((sl) => sl.id === log.id)
      );
      return {
        ...item,
        lastReplacedDate: item.lastReplacedDate < DATA_START_DATE_STR ? seed.lastReplacedDate : item.lastReplacedDate,
        nextDueDate: item.nextDueDate < DATA_START_DATE_STR ? seed.nextDueDate : item.nextDueDate,
        status: item.nextDueDate < DATA_START_DATE_STR ? seed.status : item.status,
        changeHistory: [...userRecentLogs, ...seed.changeHistory],
        createdAt: seed.createdAt,
        updatedAt: item.updatedAt.slice(0, 10) < DATA_START_DATE_STR ? seed.updatedAt : item.updatedAt
      };
    }

    return {
      ...item,
      lastReplacedDate: clampDateStrToStart(item.lastReplacedDate),
      nextDueDate: clampDateStrToStart(item.nextDueDate),
      changeHistory: (item.changeHistory || []).filter((log) => log.replacedDate >= DATA_START_DATE_STR),
      createdAt: item.createdAt.slice(0, 10) < DATA_START_DATE_STR ? '2026-10-01T00:00:00Z' : item.createdAt,
      updatedAt: item.updatedAt.slice(0, 10) < DATA_START_DATE_STR ? '2026-10-01T00:00:00Z' : item.updatedAt
    };
  });
}
