import { ConditionReading } from '../types/pdm';
import { initialMachines } from './initialMachines';
import { DEFAULT_INSPECTOR_NAME } from '../utils/periodConfig';

// ข้อมูลตรวจวัดเชิงพยากรณ์ (PdM) เริ่มต้นตั้งแต่ ต.ค. 2569 (2026-10) และตรวจวัดครบทุกเครื่องจนถึง 01/12/2026
// ผู้ตรวจ: ณัฐดนัย เคนโพธิ์
const featuredTrendReadings: ConditionReading[] = [
  // BS-01 Slot (MA2312014) - Watch trend on Upper Cutting Shaft vibration & bearing temp
  {
    id: 'pdm-bs01-1',
    machineId: 'm-01',
    machineCode: 'MA2312014',
    machineName: 'Slot',
    recordedAt: '2026-10-05 08:30',
    inspectorName: DEFAULT_INSPECTOR_NAME,
    vibrationRms: 2.1,
    temperatureC: 56,
    currentAmp: 11.4,
    ratedAmp: 14,
    pressureBar: 6.1,
    noiseStatus: 'normal',
    oilCondition: 'clean',
    notes: 'ค่าสั่นสะเทือนและอุณหภูมิลูกปืนเพลา Slot เริ่มต้นรอบ ต.ค. 2569 อยู่ในเกณฑ์ปกติ'
  },
  {
    id: 'pdm-bs01-2',
    machineId: 'm-01',
    machineCode: 'MA2312014',
    machineName: 'Slot',
    recordedAt: '2026-11-10 08:30',
    inspectorName: DEFAULT_INSPECTOR_NAME,
    vibrationRms: 2.7,
    temperatureC: 62,
    currentAmp: 12.1,
    ratedAmp: 14,
    pressureBar: 5.9,
    noiseStatus: 'normal',
    oilCondition: 'clean',
    notes: 'เริ่มพบความสั่นสะเทือนเพิ่มขึ้นเล็กน้อยบริเวณตลับลูกปืนชุด Upper Cutting'
  },
  {
    id: 'pdm-bs01-3',
    machineId: 'm-01',
    machineCode: 'MA2312014',
    machineName: 'Slot',
    recordedAt: '2026-12-01 08:30',
    inspectorName: DEFAULT_INSPECTOR_NAME,
    vibrationRms: 3.5,
    temperatureC: 68,
    currentAmp: 13.0,
    ratedAmp: 14,
    pressureBar: 5.8,
    noiseStatus: 'moderate',
    oilCondition: 'dark',
    notes: 'ตรวจรอบ 01/12/2026 ความสั่นเข้าสู่โซนเฝ้าระวัง ISO 10816 (3.5 mm/s) แนะนำเตรียมตลับลูกปืนและอัดจาระบี'
  },

  // BS-02 Cutting (MA2312001) - Healthy after PU air hose replacement
  {
    id: 'pdm-bs02-1',
    machineId: 'm-02',
    machineCode: 'MA2312001',
    machineName: 'Cutting',
    recordedAt: '2026-10-10 09:00',
    inspectorName: DEFAULT_INSPECTOR_NAME,
    vibrationRms: 2.4,
    temperatureC: 58,
    currentAmp: 7.2,
    ratedAmp: 9.5,
    pressureBar: 3.6,
    noiseStatus: 'normal',
    oilCondition: 'clean',
    notes: 'พบแรงดันลมตกก่อนเปลี่ยนสาย PU Tubing 8x5mm'
  },
  {
    id: 'pdm-bs02-2',
    machineId: 'm-02',
    machineCode: 'MA2312001',
    machineName: 'Cutting',
    recordedAt: '2026-12-01 09:00',
    inspectorName: DEFAULT_INSPECTOR_NAME,
    vibrationRms: 1.6,
    temperatureC: 49,
    currentAmp: 6.8,
    ratedAmp: 9.5,
    pressureBar: 6.2,
    noiseStatus: 'normal',
    oilCondition: 'clean',
    notes: 'ตรวจรอบ 01/12/2026 หลังเปลี่ยนสายลมและข้อต่อ One-Touch แรงดันคงที่ 6.2 bar เดินเครื่องเรียบ'
  },

  // BS-03 Long way (MA2312005) - Healthy
  {
    id: 'pdm-bs03-1',
    machineId: 'm-03',
    machineCode: 'MA2312005',
    machineName: 'Long way',
    recordedAt: '2026-12-01 09:15',
    inspectorName: DEFAULT_INSPECTOR_NAME,
    vibrationRms: 1.4,
    temperatureC: 47,
    currentAmp: 5.4,
    ratedAmp: 8.0,
    pressureBar: 6.0,
    noiseStatus: 'normal',
    oilCondition: 'clean',
    notes: 'ตรวจรอบ 01/12/2026 สภาพมอเตอร์ขับเคลื่อนและเฟืองทดปกติ'
  },

  // BS-05 Die Cut 1 (MA2312006) - Critical trend (Motor heat & vibration spike)
  {
    id: 'pdm-bs05-1',
    machineId: 'm-05',
    machineCode: 'MA2312006',
    machineName: 'Die Cut 1',
    recordedAt: '2026-10-08 10:00',
    inspectorName: DEFAULT_INSPECTOR_NAME,
    vibrationRms: 2.6,
    temperatureC: 61,
    currentAmp: 14.2,
    ratedAmp: 16.0,
    pressureBar: 6.0,
    noiseStatus: 'normal',
    oilCondition: 'clean',
    notes: 'ตรวจติดตามรอบต้นเดือน ต.ค. 2569'
  },
  {
    id: 'pdm-bs05-2',
    machineId: 'm-05',
    machineCode: 'MA2312006',
    machineName: 'Die Cut 1',
    recordedAt: '2026-11-12 10:00',
    inspectorName: DEFAULT_INSPECTOR_NAME,
    vibrationRms: 3.9,
    temperatureC: 73,
    currentAmp: 15.1,
    ratedAmp: 16.0,
    pressureBar: 5.8,
    noiseStatus: 'moderate',
    oilCondition: 'dark',
    notes: 'มีเสียงหอนเล็กน้อยที่ชุดเกียร์ขับเคลื่อนหลัก'
  },
  {
    id: 'pdm-bs05-3',
    machineId: 'm-05',
    machineCode: 'MA2312006',
    machineName: 'Die Cut 1',
    recordedAt: '2026-12-01 08:45',
    inspectorName: DEFAULT_INSPECTOR_NAME,
    vibrationRms: 4.9,
    temperatureC: 82,
    currentAmp: 16.4,
    ratedAmp: 16.0,
    pressureBar: 5.7,
    noiseStatus: 'abnormal',
    oilCondition: 'metal_debris',
    notes: 'ตรวจรอบ 01/12/2026 เตือนระดับอันตราย! พบแรงสั่น 4.9 mm/s อุณหภูมิห้องเกียร์ 82°C และเศษโลหะในน้ำมันเกียร์ ต้องวางแผนหยุดเปลี่ยนลูกปืน/เกียร์ด่วน'
  },

  // BS-09 Flexo (MA2312009) - Watch trend on roller current
  {
    id: 'pdm-bs09-1',
    machineId: 'm-09',
    machineCode: 'MA2312009',
    machineName: 'Flexo',
    recordedAt: '2026-12-01 09:40',
    inspectorName: DEFAULT_INSPECTOR_NAME,
    vibrationRms: 2.9,
    temperatureC: 66,
    currentAmp: 18.8,
    ratedAmp: 20.0,
    pressureBar: 5.9,
    noiseStatus: 'moderate',
    oilCondition: 'clean',
    notes: 'ตรวจรอบ 01/12/2026 กระแสมอเตอร์ลูกกลิ้งพิมพ์เริ่มสูงขึ้น ควรตรวจสอบแนวเพลาและตั้งสายพาน'
  }
];

const featuredMachineIds = new Set(featuredTrendReadings.map((r) => r.machineId));

// เติมประวัติการตรวจวัดสภาพเครื่องจักรให้ครบทุกเครื่อง (33 เครื่อง) จนถึงวันที่ 01/12/2026
const allMachinesBaselineReadings: ConditionReading[] = initialMachines
  .filter((m) => !featuredMachineIds.has(m.id))
  .map((m, idx) => {
    const isOffice = m.category === 'office';
    const minute = String((idx * 3) % 60).padStart(2, '0');
    const hour = String(10 + Math.floor((idx * 3) / 60)).padStart(2, '0');
    return {
      id: `pdm-${m.id}-20261201`,
      machineId: m.id,
      machineCode: m.code,
      machineName: m.name,
      recordedAt: `2026-12-01 ${hour}:${minute}`,
      inspectorName: DEFAULT_INSPECTOR_NAME,
      vibrationRms: isOffice ? 0.9 : Number((1.2 + (idx % 6) * 0.15).toFixed(1)),
      temperatureC: isOffice ? 41 : 46 + (idx % 8),
      currentAmp: isOffice ? 4.2 : Number((6.2 + (idx % 5) * 0.6).toFixed(1)),
      ratedAmp: isOffice ? 6.5 : 10.0,
      pressureBar: isOffice ? undefined : 6.0,
      noiseStatus: 'normal',
      oilCondition: 'clean',
      notes: 'ตรวจวัดสภาพเครื่องจักรรอบ 01/12/2026 ครบทุกรายการ ค่าสั่นสะเทือน อุณหภูมิ และกระแสไฟฟ้าอยู่ในเกณฑ์ปกติ'
    };
  });

export const initialPdmReadings: ConditionReading[] = [
  ...featuredTrendReadings,
  ...allMachinesBaselineReadings
];
