import type { MachineMonthlyCheckSheet, InspectionResult } from '../types/inspection';
import type { MachineAnnualPMPlan } from '../types/pm';
import type { MaintenanceTicket } from '../types/ticket';
import type { ConditionReading } from '../types/pdm';
import type { SparePartItemMaster, StockTransaction } from '../types/sparePart';
import type { MachineBOMItem } from '../types/bom';

/**
 * จุดเริ่มต้นการเก็บข้อมูลของระบบ KOCH Smart Maintenance:
 * เริ่มต้นตั้งแต่เดือน ตุลาคม พ.ศ. 2569 (2026-10) เป็นต้นไป
 * ทำการตรวจสอบทุกรายการจนถึงวันที่ 01/12/2026 (2026-12-01)
 */
export const DATA_START_YEAR = 2026;
export const DATA_START_MONTH = 10; // ตุลาคม (October)
export const DATA_START_MONTH_STR = '2026-10';
export const DATA_START_DATE_STR = '2026-10-01';
export const DATA_START_LABEL_TH = 'ต.ค. 2569';
export const DATA_START_FULL_TH = 'ตุลาคม พ.ศ. 2569 (2026)';

export const DEFAULT_INSPECTOR_NAME = 'ณัฐดนัย เคนโพธิ์';
export const DEFAULT_SUPERVISOR_NAME = 'วรรณพรรธน์';
export const INSPECTED_THROUGH_DATE_STR = '2026-12-01';
export const DATA_MIGRATION_VER = '2026-10-to-2026-12-01-nattadanai-wannaphat';

const SHORT_THAI_MONTHS = [
  'ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.',
  'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'
];

const LEGACY_INSPECTOR_PATTERN = /สมเกียรติ|วิเชียร|ประสิทธิ์|นายเปา/;
const LEGACY_SUPERVISOR_PATTERN = /เกียรติศักดิ์|สิรภพ/;

export function normalizeInspectorName(name?: string | null): string {
  if (!name || !name.trim()) return DEFAULT_INSPECTOR_NAME;
  if (name.trim() === '-') return '-';
  if (LEGACY_INSPECTOR_PATTERN.test(name)) return DEFAULT_INSPECTOR_NAME;
  return name;
}

export function normalizeSupervisorName(name?: string | null): string {
  if (!name || !name.trim()) return DEFAULT_SUPERVISOR_NAME;
  if (name.trim() === '-') return '-';
  if (LEGACY_SUPERVISOR_PATTERN.test(name)) return DEFAULT_SUPERVISOR_NAME;
  return name;
}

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

function getInspectedMaxDayForMonth(monthStr: string): number {
  if (monthStr === '2026-10') return 31;
  if (monthStr === '2026-11') return 30;
  if (monthStr === '2026-12') return 1;
  return 0;
}

/**
 * กรองตารางตรวจเช็คประจำวันให้เหลือเฉพาะข้อมูลตั้งแต่ 2026-10 (ต.ค. 2569) เป็นต้นไป
 * พร้อมเติมผลการตรวจและปรับชื่อ ผู้ตรวจ (ณัฐดนัย เคนโพธิ์) / หัวหน้าฝ่าย (วรรณพรรธน์)
 * ให้ครบทุกรายการจนถึงวันที่ 1/12/2026
 */
export function sanitizeInspectionSheets(
  sheets: MachineMonthlyCheckSheet[],
  seedSheets?: MachineMonthlyCheckSheet[]
): MachineMonthlyCheckSheet[] {
  const filtered = Array.isArray(sheets)
    ? sheets.filter((s) => s && typeof s.month === 'string' && s.month >= DATA_START_MONTH_STR)
    : [];

  const byId = new Map<string, MachineMonthlyCheckSheet>();

  for (const sheet of filtered) {
    const maxDay = getInspectedMaxDayForMonth(sheet.month);
    const [yStr, mStr] = sheet.month.split('-');
    const yearNum = parseInt(yStr, 10) || 2026;
    const monthNum = parseInt(mStr, 10) || 10;
    const updatedDays = { ...(sheet.days || {}) };

    for (let d = 1; d <= 31; d++) {
      const existingDay = updatedDays[d];
      if (d <= maxDay) {
        const isSunday = new Date(yearNum, monthNum - 1, d).getDay() === 0;
        const nextResults: Record<number, InspectionResult> = { ...(existingDay?.results || {}) };
        for (const it of sheet.items || []) {
          const cur = nextResults[it.no];
          if (cur === null || cur === undefined) {
            nextResults[it.no] = isSunday ? 'off' : 'pass';
          }
        }
        updatedDays[d] = {
          day: d,
          results: nextResults,
          ticketNos: existingDay?.ticketNos || {},
          inspectorName: isSunday ? '-' : normalizeInspectorName(existingDay?.inspectorName),
          supervisorName: isSunday ? '-' : normalizeSupervisorName(existingDay?.supervisorName),
          notes: existingDay?.notes || '',
          updatedAt: existingDay?.updatedAt
        };
      } else if (existingDay) {
        updatedDays[d] = {
          ...existingDay,
          inspectorName: existingDay.inspectorName
            ? normalizeInspectorName(existingDay.inspectorName)
            : '',
          supervisorName: existingDay.supervisorName
            ? normalizeSupervisorName(existingDay.supervisorName)
            : ''
        };
      }
    }

    byId.set(sheet.id, {
      ...sheet,
      approverName: normalizeSupervisorName(sheet.approverName) === DEFAULT_SUPERVISOR_NAME
        ? `${DEFAULT_SUPERVISOR_NAME} (หัวหน้าฝ่าย)`
        : sheet.approverName,
      days: updatedDays
    });
  }

  if (Array.isArray(seedSheets) && seedSheets.length > 0) {
    for (const seed of seedSheets) {
      if (!byId.has(seed.id)) {
        byId.set(seed.id, seed);
      }
    }
  }

  return Array.from(byId.values());
}

/**
 * ทำความสะอาดแผน PM ประจำปี:
 * - ตัดปีที่เก่ากว่า 2026 ออก
 * - สำหรับปี 2026 (2569) ล้างข้อมูลเดือน ม.ค.–ก.ย. (เดือน 1–9) เป็น unplanned
 * - ปรับปรุงแผนเดือน ต.ค. และ พ.ย. 2569 รวมถึงรอบวันที่ 1/12/2026 ให้เป็นตรวจสอบแล้ว พร้อมชื่อ ณัฐดนัย เคนโพธิ์ / วรรณพรรธน์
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
      const cleanedMonths = { ...plan.months };
      let changed = false;
      const seedPlan = seedByMachine.get(`${plan.machineId}-${plan.year}`);

      for (let m = 1; m <= 12; m++) {
        if (plan.year === DATA_START_YEAR && m < DATA_START_MONTH) {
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
          continue;
        }

        const rec = cleanedMonths[m];
        const seedRec = seedPlan?.months?.[m];

        // If month 10 or 11 of 2026 was unplanned/incomplete or had legacy names, sync completed inspection state
        if (plan.year === DATA_START_YEAR && (m === 10 || m === 11)) {
          if (seedRec && seedRec.isPlanned && (!rec || !rec.isPlanned || rec.status !== 'completed')) {
            cleanedMonths[m] = {
              ...seedRec,
              actualTechnicians: [DEFAULT_INSPECTOR_NAME],
              supervisorName: DEFAULT_SUPERVISOR_NAME
            };
            changed = true;
            continue;
          }
        }

        // For Dec 2026 week-1 machines inspected on 2026-12-01
        if (plan.year === DATA_START_YEAR && m === 12 && seedRec?.status === 'completed' && rec?.status === 'planned') {
          cleanedMonths[m] = {
            ...seedRec,
            actualTechnicians: [DEFAULT_INSPECTOR_NAME],
            supervisorName: DEFAULT_SUPERVISOR_NAME
          };
          changed = true;
          continue;
        }

        if (rec && (rec.supervisorName || (rec.actualTechnicians && rec.actualTechnicians.length > 0))) {
          const nextSup = rec.supervisorName ? normalizeSupervisorName(rec.supervisorName) : rec.supervisorName;
          const nextTechs = rec.actualTechnicians
            ? Array.from(new Set(rec.actualTechnicians.map((t) => normalizeInspectorName(t))))
            : rec.actualTechnicians;
          if (
            nextSup !== rec.supervisorName ||
            JSON.stringify(nextTechs) !== JSON.stringify(rec.actualTechnicians)
          ) {
            cleanedMonths[m] = {
              ...rec,
              supervisorName: nextSup,
              actualTechnicians: nextTechs
            };
            changed = true;
          }
        }
      }

      return changed ? { ...plan, months: cleanedMonths } : plan;
    });
}

/**
 * อัปเดตใบแจ้งซ่อมเดิมที่เก่ากว่า ต.ค. 2569 ให้เริ่มตั้งแต่ ต.ค. 2569 เป็นต้นไป
 * พร้อมปรับชื่อผู้ตรวจ/หัวหน้าฝ่ายให้เป็นมาตรฐาน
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
      continue;
    }
    if (!seenIds.has(t.id)) {
      const seedMatch = seedById.get(t.id);
      if (seedMatch && LEGACY_INSPECTOR_PATTERN.test(t.requesterName || '')) {
        result.push(seedMatch);
      } else {
        result.push(t);
      }
      seenIds.add(t.id);
    }
  }

  return result.length > 0 ? result : [...seedTickets];
}

/**
 * อัปเดตข้อมูลตรวจวัดเชิงพยากรณ์ (PdM) ที่เก่ากว่า ต.ค. 2569 ให้เริ่มตั้งแต่ ต.ค. 2569
 * พร้อมเติมรายการตรวจวัดครบทุกเครื่องจนถึง 1/12/2026 และปรับชื่อผู้ตรวจเป็น ณัฐดนัย เคนโพธิ์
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
      result.push({
        ...r,
        inspectorName: normalizeInspectorName(r.inspectorName)
      });
      seenIds.add(r.id);
    }
  }

  // Ensure every seed reading (covering all machines up to 2026-12-01) is present
  for (const sr of seedReadings) {
    if (!seenIds.has(sr.id)) {
      result.push(sr);
      seenIds.add(sr.id);
    }
  }

  return result;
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
      result.push({
        ...tx,
        operator: LEGACY_INSPECTOR_PATTERN.test(tx.operator || '') ? DEFAULT_INSPECTOR_NAME : tx.operator
      });
      seenIds.add(tx.id);
    }
  }

  return result.length > 0 ? result : [...seedTransactions];
}

/**
 * ปรับวันที่และชื่อช่างผู้เปลี่ยนของ BOM เครื่องจักรให้เริ่มตั้งแต่ ต.ค. 2569 เป็นต้นไป
 */
export function sanitizeBOMItems(
  items: MachineBOMItem[],
  seedItems: MachineBOMItem[]
): MachineBOMItem[] {
  if (!Array.isArray(items)) return [...seedItems];
  const seedById = new Map(seedItems.map((b) => [b.id, b]));
  return items.map((item) => {
    const seed = seedById.get(item.id);
    const normalizedHistory = (item.changeHistory || []).map((log) => ({
      ...log,
      technician: normalizeInspectorName(log.technician)
    }));

    const hasOldDates =
      (item.lastReplacedDate && item.lastReplacedDate < DATA_START_DATE_STR) ||
      (item.nextDueDate && item.nextDueDate < DATA_START_DATE_STR) ||
      (item.createdAt && item.createdAt.slice(0, 10) < DATA_START_DATE_STR);

    if (!hasOldDates) {
      return {
        ...item,
        changeHistory: normalizedHistory
      };
    }

    if (seed) {
      const userRecentLogs = normalizedHistory.filter(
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
      changeHistory: normalizedHistory.filter((log) => log.replacedDate >= DATA_START_DATE_STR),
      createdAt: item.createdAt.slice(0, 10) < DATA_START_DATE_STR ? '2026-10-01T00:00:00Z' : item.createdAt,
      updatedAt: item.updatedAt.slice(0, 10) < DATA_START_DATE_STR ? '2026-10-01T00:00:00Z' : item.updatedAt
    };
  });
}
