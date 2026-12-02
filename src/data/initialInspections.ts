import { 
  MachineMonthlyCheckSheet, 
  DEFAULT_INSPECTION_ITEMS, 
  SLOT_INSPECTION_ITEMS, 
  CUTTING_INSPECTION_ITEMS, 
  DailyCheckItem,
  DayCheckRecord, 
  InspectionResult 
} from '../types/inspection';
import { initialMachines } from './initialMachines';
import {
  DATA_START_MONTH_STR,
  DEFAULT_INSPECTOR_NAME,
  DEFAULT_SUPERVISOR_NAME,
  clampMonthStrToStart
} from '../utils/periodConfig';

export function getMachineDefaultItems(machineCode: string, machineName: string): DailyCheckItem[] {
  const code = (machineCode || '').toUpperCase();
  const name = (machineName || '').toLowerCase();

  if (code === 'MA2312014' || name.includes('slot') || code === 'BS-01') {
    return JSON.parse(JSON.stringify(SLOT_INSPECTION_ITEMS));
  }
  if (code === 'MA2312001' || name.includes('cutting') || code === 'BS-02') {
    return JSON.parse(JSON.stringify(CUTTING_INSPECTION_ITEMS));
  }
  return JSON.parse(JSON.stringify(DEFAULT_INSPECTION_ITEMS));
}

export function createEmptyMonthSheet(
  machineId: string,
  month: string = DATA_START_MONTH_STR,
  machineInfo?: { id: string; code?: string; tagCode?: string; name?: string; department?: string }
): MachineMonthlyCheckSheet {
  const safeMonth = clampMonthStrToStart(month);
  const machine = initialMachines.find((m) => m.id === machineId) || machineInfo || initialMachines[0];
  const machineCode = machine.code || machineId;
  const machineName = machine.name || 'เครื่องจักร';
  const tagCode = machine.tagCode || machineCode;
  const items = getMachineDefaultItems(machineCode, machineName);
  
  const days: Record<number, DayCheckRecord> = {};
  for (let d = 1; d <= 31; d++) {
    const results: Record<number, InspectionResult> = {};
    for (const it of items) {
      results[it.no] = null;
    }
    days[d] = {
      day: d,
      results,
      ticketNos: {},
      inspectorName: '',
      supervisorName: '',
      notes: ''
    };
  }

  return {
    id: `sheet-${machineId}-${safeMonth}`,
    machineId,
    machineNo: machineCode,
    machineName: `${tagCode} : ${machineName}`,
    department: machine.department || 'ฝ่ายผลิต',
    month: safeMonth,
    items,
    days,
    remarks: 'ตรวจเช็คตามเกณฑ์มาตรฐานการตรวจสอบประจำวัน KOCH ก่อนเริ่มงานทุกเช้า 08:00 น. (เริ่มตรวจสอบ 19 ต.ค. 2569)',
    approverName: `${DEFAULT_SUPERVISOR_NAME} (หัวหน้าฝ่าย)`,
    approvedDate: safeMonth === '2026-10' ? '2026-10-19' : `${safeMonth}-01`,
    formCode: 'FM-MN01-04 Rev.00 Date 19/10/2026',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

// Generate seeded sheets starting from 19 October 2026 (19/10/2026) through 1 December 2026 (2026-12-01)
// เฉพาะเครื่องที่มีในแผน PM ประจำปีของเดือนนั้น | ผู้ตรวจ: ณัฐดนัย เคนโพธิ์ | หัวหน้าฝ่าย: วรรณพรรธน์
export function generateInitialCheckSheets(): MachineMonthlyCheckSheet[] {
  const seededMonths: { monthStr: string; year: number; monthIndex: number; startDay: number; maxDay: number }[] = [
    { monthStr: '2026-10', year: 2026, monthIndex: 9, startDay: 19, maxDay: 31 }, // ตุลาคม 2569 (เริ่มตรวจ 19-31)
    { monthStr: '2026-11', year: 2026, monthIndex: 10, startDay: 1, maxDay: 30 }, // พฤศจิกายน 2569 (ครบทุกวัน 1-30)
    { monthStr: '2026-12', year: 2026, monthIndex: 11, startDay: 1, maxDay: 1 }   // ธันวาคม 2569 (ตรวจถึงวันที่ 1/12/2026)
  ];

  const allSheets: MachineMonthlyCheckSheet[] = [];

  for (const cfg of seededMonths) {
    for (const machine of initialMachines) {
      const sheet = createEmptyMonthSheet(machine.id, cfg.monthStr);
      const items = sheet.items;

      // แอร์ Office (หมวด office) ไม่มีในแผน PM เดือน ต.ค. และ พ.ย. (PM รอบ 3 เดือน: มี.ค., มิ.ย., ก.ย., ธ.ค.) -> ไม่ต้องตรวจสอบ
      const isPlannedInMonth =
        machine.category === 'office' ? (cfg.monthIndex + 1) % 3 === 0 : true;

      if (!isPlannedInMonth) {
        allSheets.push(sheet);
        continue;
      }

      for (let d = cfg.startDay; d <= cfg.maxDay; d++) {
        const dateObj = new Date(cfg.year, cfg.monthIndex, d);
        const isSunday = dateObj.getDay() === 0;

        const results: Record<number, InspectionResult> = {};
        const ticketNos: Record<number, string> = {};

        for (const it of items) {
          if (isSunday) {
            results[it.no] = 'off'; // ■ ไม่ทำการตรวจ (วันหยุดประจำสัปดาห์)
          } else if (cfg.monthStr === '2026-10' && machine.tagCode === 'BS-01' && d === 21 && it.no === 3) {
            results[it.no] = 'abnormal'; // X
            ticketNos[it.no] = 'MN-202610-001';
            it.repairTicketNo = 'MN-202610-001';
          } else if (cfg.monthStr === '2026-10' && machine.tagCode === 'BS-02' && d === 24 && it.no === 6) {
            results[it.no] = 'abnormal'; // X
            ticketNos[it.no] = 'MN-202610-003';
            it.repairTicketNo = 'MN-202610-003';
          } else {
            results[it.no] = 'pass'; // ✓
          }
        }

        sheet.days[d] = {
          day: d,
          results,
          ticketNos,
          inspectorName: isSunday ? '-' : DEFAULT_INSPECTOR_NAME,
          supervisorName: isSunday ? '-' : DEFAULT_SUPERVISOR_NAME,
          notes: (cfg.monthStr === '2026-10' && machine.tagCode === 'BS-01' && d === 21)
            ? 'ตรวจพบ Upper Cutting หลวมคลอน แจ้งเปิดใบซ่อม MN-202610-001'
            : (cfg.monthStr === '2026-10' && machine.tagCode === 'BS-02' && d === 24)
              ? 'ตรวจพบแรงดันลมตกเหลือ 3.5 Bar แจ้งเปิดใบซ่อม MN-202610-003'
              : ''
        };
      }

      allSheets.push(sheet);
    }
  }

  return allSheets;
}

export const initialInspectionSheets: MachineMonthlyCheckSheet[] = generateInitialCheckSheets();
