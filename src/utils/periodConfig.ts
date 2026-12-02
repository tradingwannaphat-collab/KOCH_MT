import type { MachineMonthlyCheckSheet, InspectionResult } from '../types/inspection';
import type { MachineAnnualPMPlan } from '../types/pm';
import type { MaintenanceTicket } from '../types/ticket';
import type { ConditionReading } from '../types/pdm';
import type { SparePartItemMaster, StockTransaction } from '../types/sparePart';
import type { MachineBOMItem } from '../types/bom';

/**
 * จุดเริ่มต้นการเก็บข้อมูลของระบบ KOCH Smart Maintenance:
 * เริ่มต้นตรวจสอบทั้งหมดตั้งแต่วันที่ 19 ตุลาคม พ.ศ. 2569 (19/10/2026) เป็นต้นไป
 * ทำการตรวจสอบทุกรายการที่มีในแผน PM ประจำปีจนถึงวันที่ 01/12/2026
 */
export const DATA_START_YEAR = 2026;
export const DATA_START_MONTH = 10; // ตุลาคม (October)
export const DATA_START_DAY = 19; // เริ่มตรวจสอบวันที่ 19 ต.ค. 2569
export const DATA_START_MONTH_STR = '2026-10';
export const DATA_START_DATE_STR = '2026-10-19';
export const DATA_START_LABEL_TH = '19 ต.ค. 2569';
export const DATA_START_FULL_TH = '19 ตุลาคม พ.ศ. 2569 (19/10/2026)';

export const DEFAULT_INSPECTOR_NAME = 'ณัฐดนัย เคนโพธิ์';
export const DEFAULT_SUPERVISOR_NAME = 'วรรณพรรธน์';
export const INSPECTED_THROUGH_DATE_STR = '2026-12-01';
export const DATA_MIGRATION_VER = '2026-10-19-backup3-pm-live-sync-v1';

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

export function isBeforeDataStartDate(monthStr: string, day: number): boolean {
  if (!monthStr || !/^\d{4}-\d{2}$/.test(monthStr)) return false;
  if (monthStr < DATA_START_MONTH_STR) return true;
  if (monthStr === DATA_START_MONTH_STR && day < DATA_START_DAY) return true;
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
 * ตรวจสอบว่าเครื่องจักรมีรายการอยู่ในแผน PM ประจำปีสำหรับเดือนนั้นหรือไม่
 * ตัวที่ไม่มีในแผน PM ประจำปี (หรือเดือนนั้นไม่ได้วางแผน isPlanned = false) -> ไม่ต้องตรวจสอบ
 */
export function isMachinePlannedInPMForMonth(
  machineId: string,
  monthStr: string,
  pmPlans?: MachineAnnualPMPlan[]
): boolean {
  if (!Array.isArray(pmPlans) || pmPlans.length === 0) return true;
  const [yStr, mStr] = (monthStr || DATA_START_MONTH_STR).split('-');
  const year = parseInt(yStr, 10) || DATA_START_YEAR;
  const monthNum = parseInt(mStr, 10) || DATA_START_MONTH;

  const yearPlans = pmPlans.filter((p) => p && p.year === year);
  if (yearPlans.length === 0) {
    // Fallback: check if machine exists in ANY year's PM plan (e.g. 2028+ when only 2026-2027 loaded)
    const anyPlan = pmPlans.find((p) => p && p.machineId === machineId);
    if (!anyPlan) return false;
    const anyRec = anyPlan.months?.[monthNum];
    return Boolean(anyRec && anyRec.isPlanned && anyRec.status !== 'unplanned');
  }

  const plan = yearPlans.find((p) => p.machineId === machineId);
  if (!plan) return false;
  const rec = plan.months?.[monthNum];
  return Boolean(rec && rec.isPlanned && rec.status !== 'unplanned');
}

/**
 * ตรวจสอบว่าเครื่องจักรมีชื่ออยู่ในแผน PM ประจำปี (อย่างน้อย 1 เดือนในปีนั้น) หรือไม่
 */
export function isMachineInAnnualPMYear(
  machineId: string,
  year: number,
  pmPlans?: MachineAnnualPMPlan[]
): boolean {
  if (!Array.isArray(pmPlans) || pmPlans.length === 0) return true;
  const plan = pmPlans.find((p) => p && p.machineId === machineId && p.year === year);
  if (!plan) return false;
  return Object.values(plan.months || {}).some((rec) => rec && rec.isPlanned && rec.status !== 'unplanned');
}

function getInspectedMaxDayForMonth(monthStr: string): number {
  if (monthStr === '2026-10') return 31;
  if (monthStr === '2026-11') return 30;
  if (monthStr === '2026-12') return 1;
  return 0;
}

function buildEmptyDayRecord(day: number, items: { no: number }[]) {
  const results: Record<number, InspectionResult> = {};
  for (const it of items) {
    results[it.no] = null;
  }
  return {
    day,
    results,
    ticketNos: {},
    inspectorName: '',
    supervisorName: '',
    notes: ''
  };
}

/**
 * กรองตารางตรวจเช็คประจำวันให้เริ่มตั้งแต่วันที่ 19 ต.ค. 2569 (19/10/2026) เป็นต้นไป:
 * - ล้างวันก่อน 19/10/2026 (วันที่ 1-18 ต.ค. 2569) ให้ว่างทั้งหมด
 * - หากระบุ pmPlans: เครื่องที่ไม่มีแผน PM ในเดือนนั้น ไม่ต้องทำการตรวจสอบ (ล้างผลการตรวจเป็นว่าง)
 * - รักษาผลการตรวจที่ผู้ใช้แก้ไขไว้ทั้งหมด (ไม่เขียนทับค่าที่ผู้ใช้บันทึกเอง)
 */
export function sanitizeInspectionSheets(
  sheets: MachineMonthlyCheckSheet[],
  seedSheets?: MachineMonthlyCheckSheet[],
  pmPlans?: MachineAnnualPMPlan[]
): MachineMonthlyCheckSheet[] {
  const filtered = Array.isArray(sheets)
    ? sheets.filter((s) => s && typeof s.month === 'string' && s.month >= DATA_START_MONTH_STR)
    : [];

  const byId = new Map<string, MachineMonthlyCheckSheet>();

  for (const sheet of filtered) {
    const items = Array.isArray(sheet.items) ? sheet.items : [];
    const updatedDays = { ...(sheet.days || {}) };
    const plannedInPM = isMachinePlannedInPMForMonth(sheet.machineId, sheet.month, pmPlans);

    if (!plannedInPM) {
      // ตัวที่ไม่มีในแผน PM ประจำปีของเดือนนี้ -> ไม่ต้องตรวจสอบ
      for (let d = 1; d <= 31; d++) {
        updatedDays[d] = buildEmptyDayRecord(d, items);
      }
    } else {
      const maxDay = getInspectedMaxDayForMonth(sheet.month);
      const [yStr, mStr] = sheet.month.split('-');
      const yearNum = parseInt(yStr, 10) || 2026;
      const monthNum = parseInt(mStr, 10) || 10;

      for (let d = 1; d <= 31; d++) {
        if (isBeforeDataStartDate(sheet.month, d)) {
          // ก่อนวันที่ 19/10/2026 -> ยังไม่เริ่มตรวจสอบ (ล้างให้ว่าง)
          updatedDays[d] = buildEmptyDayRecord(d, items);
          continue;
        }

        const existingDay = updatedDays[d];
        if (d <= maxDay) {
          const isSunday = new Date(yearNum, monthNum - 1, d).getDay() === 0;
          const nextResults: Record<number, InspectionResult> = { ...(existingDay?.results || {}) };
          for (const it of items) {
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
 * ทำความสะอาดแผน PM ประจำปีโดย **ไม่เขียนทับการแก้ไขของผู้ใช้**:
 * - ตัดปีที่เก่ากว่า 2026 ออก
 * - สำหรับปี 2026 (2569) เดือน ม.ค.–ก.ย. (เดือน 1–9) เป็น unplanned
 * - ปรับวันที่ในเดือน ต.ค. 2569 ที่เก่ากว่า 19/10/2026 ให้เริ่มตั้งแต่ 19/10/2026 เป็นต้นไป
 * - ล้าง actualDate ที่ค้างอยู่ในช่อง unplanned
 * - รักษาสถานะที่ผู้ใช้แก้ไข (planned / unplanned / completed / in_progress / delayed) ไว้ครบถ้วน
 */
export function sanitizePMPlans(
  plans: MachineAnnualPMPlan[],
  _seedPlans?: MachineAnnualPMPlan[]
): MachineAnnualPMPlan[] {
  if (!Array.isArray(plans)) return [];

  const shiftOctDateToStart = (dateStr?: string, week?: number): string | undefined => {
    if (!dateStr) return dateStr;
    if (dateStr >= DATA_START_DATE_STR) return dateStr;
    if (dateStr.startsWith('2026-10-')) {
      const shiftedDays: Record<number, string> = {
        1: '2026-10-19',
        2: '2026-10-22',
        3: '2026-10-26',
        4: '2026-10-29'
      };
      return shiftedDays[week || 1] || DATA_START_DATE_STR;
    }
    return clampDateStrToStart(dateStr);
  };

  return plans
    .filter((p) => p && p.year >= DATA_START_YEAR)
    .map((plan) => {
      const cleanedMonths = { ...plan.months };
      let changed = false;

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
        if (!rec) continue;

        const nextRec = { ...rec };
        let recChanged = false;

        // If unplanned, clear stale actualDate
        if ((!nextRec.isPlanned || nextRec.status === 'unplanned') && nextRec.actualDate) {
          delete nextRec.actualDate;
          recChanged = true;
        }

        // Clamp Oct 2026 dates to >= 2026-10-19
        if (plan.year === DATA_START_YEAR && m === DATA_START_MONTH) {
          const shiftedPlanned = shiftOctDateToStart(nextRec.plannedDate, nextRec.plannedWeek);
          if (shiftedPlanned !== nextRec.plannedDate) {
            nextRec.plannedDate = shiftedPlanned;
            recChanged = true;
          }
          const shiftedActual = shiftOctDateToStart(nextRec.actualDate, nextRec.plannedWeek);
          if (shiftedActual !== nextRec.actualDate) {
            nextRec.actualDate = shiftedActual;
            recChanged = true;
          }
        }

        // Normalize legacy names while preserving custom user edits
        if (nextRec.supervisorName) {
          const nextSup = normalizeSupervisorName(nextRec.supervisorName);
          if (nextSup !== nextRec.supervisorName) {
            nextRec.supervisorName = nextSup;
            recChanged = true;
          }
        }
        if (Array.isArray(nextRec.actualTechnicians) && nextRec.actualTechnicians.length > 0) {
          const nextTechs = Array.from(new Set(nextRec.actualTechnicians.map((t) => normalizeInspectorName(t))));
          if (JSON.stringify(nextTechs) !== JSON.stringify(nextRec.actualTechnicians)) {
            nextRec.actualTechnicians = nextTechs;
            recChanged = true;
          }
        }

        if (recChanged) {
          cleanedMonths[m] = nextRec;
          changed = true;
        }
      }

      return changed ? { ...plan, months: cleanedMonths } : plan;
    });
}

/**
 * อัปเดตใบแจ้งซ่อมเดิมที่เก่ากว่า 19 ต.ค. 2569 ให้เริ่มตั้งแต่ 19 ต.ค. 2569 เป็นต้นไป
 * โดยรักษาใบแจ้งซ่อมทั้งหมดที่ผู้ใช้สร้างและรูปถ่ายไว้ครบถ้วน
 */
export function sanitizeTickets(
  tickets: MaintenanceTicket[],
  seedTickets: MaintenanceTicket[]
): MaintenanceTicket[] {
  if (!Array.isArray(tickets)) return [...seedTickets];
  const result: MaintenanceTicket[] = [];
  const seenIds = new Set<string>();

  for (const t of tickets) {
    if (!t || !t.id || seenIds.has(t.id)) continue;
    seenIds.add(t.id);

    const reqDate = t.requestDate ? clampDateStrToStart(t.requestDate) : DATA_START_DATE_STR;
    const startDate = t.startDate ? clampDateStrToStart(t.startDate) : t.startDate;
    const endDate = t.endDate ? clampDateStrToStart(t.endDate) : t.endDate;

    result.push({
      ...t,
      requestDate: reqDate,
      startDate,
      endDate,
      requesterSign: t.requesterSign
        ? {
            ...t.requesterSign,
            date: t.requesterSign.date ? clampDateStrToStart(t.requesterSign.date) : t.requesterSign.date
          }
        : t.requesterSign
    });
  }

  return result.length > 0 ? result : [...seedTickets];
}

/**
 * อัปเดตข้อมูลตรวจวัดเชิงพยากรณ์ (PdM) ให้เริ่มตั้งแต่ 19 ต.ค. 2569 เป็นต้นไป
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
    if (!r || !r.id || seenIds.has(r.id)) continue;
    const datePart = (r.recordedAt || '').slice(0, 10);
    if (datePart && datePart < DATA_START_DATE_STR) {
      const updatedSeed = seedById.get(r.id);
      if (updatedSeed && !seenIds.has(updatedSeed.id)) {
        result.push(updatedSeed);
        seenIds.add(updatedSeed.id);
      } else {
        result.push({
          ...r,
          recordedAt: `${DATA_START_DATE_STR}${(r.recordedAt || '').slice(10) || 'T08:30:00'}`,
          inspectorName: normalizeInspectorName(r.inspectorName)
        });
        seenIds.add(r.id);
      }
      continue;
    }
    result.push({
      ...r,
      inspectorName: normalizeInspectorName(r.inspectorName)
    });
    seenIds.add(r.id);
  }

  return result.length > 0 ? result : [...seedReadings];
}

/**
 * ปรับวันที่ของสแปร์พาร์ทและประวัติรับ-เบิกให้เริ่มตั้งแต่ 19 ต.ค. 2569 เป็นต้นไป โดยรักษาจำนวนสต๊อกและรายการที่ผู้ใช้เพิ่มไว้ครบถ้วน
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
        ? (seed?.lastRestockedDate && seed.lastRestockedDate >= DATA_START_DATE_STR ? seed.lastRestockedDate : DATA_START_DATE_STR)
        : p.lastRestockedDate;
    const nextUsed =
      p.lastUsedDate && p.lastUsedDate < DATA_START_DATE_STR
        ? (seed?.lastUsedDate && seed.lastUsedDate >= DATA_START_DATE_STR ? seed.lastUsedDate : DATA_START_DATE_STR)
        : p.lastUsedDate;
    const nextCreated =
      p.createdAt && p.createdAt.slice(0, 10) < DATA_START_DATE_STR
        ? '2026-10-19T00:00:00Z'
        : p.createdAt;
    const nextUpdated =
      p.updatedAt && p.updatedAt.slice(0, 10) < DATA_START_DATE_STR
        ? '2026-10-19T00:00:00Z'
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
  const result: StockTransaction[] = [];
  const seenIds = new Set<string>();

  for (const tx of transactions) {
    if (!tx || !tx.id || seenIds.has(tx.id)) continue;
    seenIds.add(tx.id);
    result.push({
      ...tx,
      date: tx.date ? clampDateStrToStart(tx.date) : DATA_START_DATE_STR,
      operator: LEGACY_INSPECTOR_PATTERN.test(tx.operator || '') ? DEFAULT_INSPECTOR_NAME : tx.operator
    });
  }

  return result;
}

/**
 * ปรับวันที่และชื่อช่างผู้เปลี่ยนของ BOM เครื่องจักรให้เริ่มตั้งแต่ 19 ต.ค. 2569 เป็นต้นไป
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
      replacedDate: clampDateStrToStart(log.replacedDate),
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

    return {
      ...item,
      lastReplacedDate: clampDateStrToStart(item.lastReplacedDate),
      nextDueDate: clampDateStrToStart(item.nextDueDate),
      changeHistory: normalizedHistory,
      createdAt: item.createdAt && item.createdAt.slice(0, 10) < DATA_START_DATE_STR ? (seed?.createdAt || '2026-10-19T00:00:00Z') : item.createdAt,
      updatedAt: item.updatedAt && item.updatedAt.slice(0, 10) < DATA_START_DATE_STR ? (seed?.updatedAt || '2026-10-19T00:00:00Z') : item.updatedAt
    };
  });
}
