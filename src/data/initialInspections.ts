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
import { DATA_START_MONTH_STR, clampMonthStrToStart } from '../utils/periodConfig';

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
    remarks: 'ตรวจเช็คตามเกณฑ์มาตรฐานการตรวจสอบประจำวัน KOCH ก่อนเริ่มงานทุกเช้า 08:00 น. (เริ่มต้นบันทึกข้อมูล พ.ย. 2569)',
    approverName: 'สิรภพ ชูสิทธิ์ (ผู้จัดการโรงงาน บางแสน BS)',
    approvedDate: `${safeMonth}-01`,
    formCode: 'FM-MN01-04 Rev.00 Date 19/10/2026',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

// Generate seeded sheets starting from November 2026 (พฤศจิกายน พ.ศ. 2569)
export function generateInitialCheckSheets(): MachineMonthlyCheckSheet[] {
  const currentMonth = DATA_START_MONTH_STR; // '2026-11'
  
  return initialMachines.map((machine, mIdx) => {
    const sheet = createEmptyMonthSheet(machine.id, currentMonth);
    const items = sheet.items;
    
    // Fill days 1 to 15 of November 2026 (2026-11-01 to 2026-11-15)
    for (let d = 1; d <= 15; d++) {
      const dateObj = new Date(2026, 10, d); // Month 10 = November
      const isSunday = dateObj.getDay() === 0;

      const results: Record<number, InspectionResult> = {};
      const ticketNos: Record<number, string> = {};

      for (const it of items) {
        if (isSunday) {
          results[it.no] = 'off'; // ■ ไม่ทำการตรวจ (วันหยุดประจำสัปดาห์)
        } else {
          // On machine BS-01 (Slot) on Nov 5, item 3 (Upper Cutting) had abnormal check
          // On machine BS-02 (Cutting) on Nov 10, item 6 had abnormal pneumatic pressure
          if (machine.tagCode === 'BS-01' && d === 5 && it.no === 3) {
            results[it.no] = 'abnormal'; // X
            ticketNos[it.no] = 'MN-202611-001';
            it.repairTicketNo = 'MN-202611-001';
          } else if (machine.tagCode === 'BS-02' && d === 10 && it.no === 6) {
            results[it.no] = 'abnormal'; // X
            ticketNos[it.no] = 'MN-202611-003';
            it.repairTicketNo = 'MN-202611-003';
          } else {
            results[it.no] = 'pass'; // ✓
          }
        }
      }

      sheet.days[d] = {
        day: d,
        results,
        ticketNos,
        inspectorName: isSunday ? '-' : (mIdx % 2 === 0 ? 'สมเกียรติ ม.' : 'วิเชียร ก.'),
        supervisorName: isSunday ? '-' : 'เกียรติศักดิ์ พ.',
        notes: (machine.tagCode === 'BS-01' && d === 5)
          ? 'ตรวจพบ Upper Cutting หลวมคลอน แจ้งเปิดใบซ่อม MN-202611-001'
          : (machine.tagCode === 'BS-02' && d === 10)
            ? 'ตรวจพบแรงดันลมตกเหลือ 3.5 Bar แจ้งเปิดใบซ่อม MN-202611-003'
            : ''
      };
    }

    return sheet;
  });
}

export const initialInspectionSheets: MachineMonthlyCheckSheet[] = generateInitialCheckSheets();
