import React, { useState, useRef, useMemo } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Printer,
  Download,
  X,
  Wrench,
  AlertTriangle,
  Scissors,
  Loader2,
  QrCode,
  FileText,
  Copy,
  Tag
} from 'lucide-react';
import { MachineAsset, MaintenanceTicket, TicketStatus } from '../types/ticket';
import { DEFAULT_INSPECTOR_NAME, DEFAULT_SUPERVISOR_NAME } from '../utils/periodConfig';
import { exportPagesToPdf, printElementOnly } from '../utils/pdfExport';

export type RepairTagStatusVariant = 'under_repair' | 'repair_required';
export type RepairTagLayoutStyle = 'koch_detailed' | 'classic_4tier';

export const ACTIVE_REPAIR_TICKET_STATUSES: TicketStatus[] = [
  'pending',
  'acknowledged',
  'in_progress',
  'waiting_parts',
  'testing'
];

export function getMachineActiveTickets(
  machine: MachineAsset,
  tickets: MaintenanceTicket[]
): MaintenanceTicket[] {
  return tickets.filter((t) => {
    if (!ACTIVE_REPAIR_TICKET_STATUSES.includes(t.status)) return false;
    const matchCode = t.machineNo === machine.code;
    const matchTag = Boolean(machine.tagCode && t.machineNo === machine.tagCode);
    return matchCode || matchTag;
  });
}

export function isMachineUnderRepair(
  machine: MachineAsset,
  tickets: MaintenanceTicket[]
): boolean {
  if (machine.status === 'maintenance' || machine.status === 'breakdown') return true;
  return getMachineActiveTickets(machine, tickets).length > 0;
}

export function getDefaultRepairTagStatus(
  machine: MachineAsset,
  activeTickets: MaintenanceTicket[]
): RepairTagStatusVariant {
  if (activeTickets.some((t) => t.status === 'in_progress' || t.status === 'testing')) {
    return 'under_repair';
  }
  if (activeTickets.some((t) => t.status === 'pending' || t.status === 'acknowledged' || t.status === 'waiting_parts')) {
    return 'repair_required';
  }
  if (machine.status === 'breakdown') return 'repair_required';
  return 'under_repair';
}

export function getRepairStatusThaiBadge(
  machine: MachineAsset,
  activeTickets: MaintenanceTicket[]
): { label: string; tone: 'red' | 'amber' } {
  const primary = activeTickets[0];
  if (primary) {
    if (primary.status === 'in_progress') return { label: 'กำลังซ่อมแซม', tone: 'red' };
    if (primary.status === 'testing') return { label: 'ทดสอบหลังซ่อม', tone: 'amber' };
    if (primary.status === 'waiting_parts') return { label: 'รออะไหล่ซ่อม', tone: 'amber' };
    if (primary.status === 'acknowledged') return { label: 'รับแจ้งรอซ่อม', tone: 'red' };
    return { label: 'รอซ่อมแซม', tone: 'red' };
  }
  if (machine.status === 'breakdown') return { label: 'เครื่องเสีย / รอซ่อม', tone: 'red' };
  return { label: 'กำลังซ่อมบำรุง', tone: 'amber' };
}

function formatThaiShortDate(dateStr?: string): string {
  if (!dateStr) return '';
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return dateStr;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export interface RepairStatusTagVisualProps {
  machine?: MachineAsset | null;
  ticket?: MaintenanceTicket | null;
  statusVariant: RepairTagStatusVariant;
  layoutStyle?: RepairTagLayoutStyle;
  isBlank?: boolean;
  showQrCode?: boolean;
  showCutLines?: boolean;
  customNote?: string;
  customTechnician?: string;
  compact?: boolean;
}

export const RepairStatusTagVisual: React.FC<RepairStatusTagVisualProps> = ({
  machine,
  ticket,
  statusVariant,
  layoutStyle = 'koch_detailed',
  isBlank = false,
  showQrCode = true,
  showCutLines = true,
  customNote,
  customTechnician,
  compact = false
}) => {
  const displayTag = machine?.tagCode || machine?.code || 'BS-__';
  const machineCode = machine?.code || '';
  const machineName = machine?.name || '';
  const ticketNo = ticket?.ticketNo || '';
  const issueText =
    customNote !== undefined && customNote.trim() !== ''
      ? customNote.trim()
      : ticket?.problemDescription || '';

  const primaryTech =
    customTechnician !== undefined && customTechnician.trim() !== ''
      ? customTechnician.trim()
      : ticket?.technicians?.find((t) => t && t.trim() !== '') || DEFAULT_INSPECTOR_NAME;

  const requestDateDisplay = ticket?.requestDate
    ? `${formatThaiShortDate(ticket.requestDate)}${ticket.requestTime ? ` ${ticket.requestTime}` : ''}`
    : '';

  const baseAppUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const qrValue = machine
    ? `${baseAppUrl}/?machine=${encodeURIComponent(machine.code)}`
    : `${baseAppUrl}/`;

  const redTitleTh = statusVariant === 'under_repair' ? 'กำลังซ่อมแซม' : 'รอซ่อมแซม';
  const redTitleEn = statusVariant === 'under_repair' ? 'UNDER REPAIR' : 'REPAIR REQUIRED';
  const redSubWarning =
    statusVariant === 'under_repair'
      ? 'ห้ามเปิดสวิตช์เดินเครื่อง • DO NOT OPERATE'
      : 'เครื่องชำรุด รอการซ่อมแซม • OUT OF SERVICE';

  const statusPillLabel =
    ticket?.status === 'waiting_parts'
      ? 'สถานะ: รออะไหล่ (Waiting Parts)'
      : ticket?.status === 'testing'
      ? 'สถานะ: ทดสอบเดินเครื่อง (Testing)'
      : statusVariant === 'under_repair'
      ? 'สถานะ: ช่างกำลังดำเนินการซ่อม'
      : 'สถานะ: แจ้งซ่อม / รอเข้าซ่อม';

  return (
    <div
      className={`bg-white flex flex-col items-center justify-center ${
        showCutLines ? 'p-2 border border-dashed border-slate-400' : 'p-1'
      }`}
    >
      <div className="w-full max-w-[330px] bg-white text-slate-950 flex flex-col select-none">
        {/* Top Chamfered Hanging Header + Metallic Grommet Hole (SVG for crisp Print & html2canvas PDF) */}
        <svg
          viewBox="0 0 320 62"
          className="w-full h-auto block"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          {/* Chamfered white tag top with crisp dark outline */}
          <polygon
            points="1,62 1,56 76,2 244,2 319,56 319,62"
            fill="#ffffff"
            stroke="#0f172a"
            strokeWidth="2.4"
            strokeLinejoin="miter"
          />
          {/* Mask bottom stroke of polygon so it joins seamlessly with rectangular body */}
          <line x1="2.5" y1="61.5" x2="317.5" y2="61.5" stroke="#ffffff" strokeWidth="3.5" />

          {/* Outer black grommet ring */}
          <circle cx="160" cy="30" r="16.5" fill="#0f172a" />
          {/* Metallic inner bevel */}
          <circle cx="160" cy="30" r="11.5" fill="#cbd5e1" stroke="#475569" strokeWidth="1" />
          {/* Center punch hole */}
          <circle cx="160" cy="30" r="7.2" fill="#ffffff" stroke="#64748b" strokeWidth="0.9" />

          {/* Subtle industrial labels beside grommet */}
          <text
            x="92"
            y="49"
            fontSize="8.5"
            fontWeight="800"
            fill="#dc2626"
            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
            textAnchor="middle"
          >
            KOCH BS
          </text>
          <text
            x="228"
            y="49"
            fontSize="8.5"
            fontWeight="700"
            fill="#334155"
            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
            textAnchor="middle"
          >
            FM-MN01-03
          </text>
        </svg>

        {/* Main Tag Body */}
        <div className="border-x-[2px] border-b-[2px] border-slate-900 bg-white -mt-[1px] flex flex-col">
          {/* Machine Identification Strip */}
          <div className="mx-2.5 mb-2 border border-slate-900 rounded-xs overflow-hidden">
            <div className="bg-slate-900 text-white px-2.5 py-1 flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold tracking-wide uppercase">
                MACHINE TAG
              </span>
              <span className="font-mono font-black text-sm tracking-tight tabular-nums text-amber-300">
                {isBlank ? 'BS-______' : displayTag}
              </span>
            </div>
            <div className="px-2.5 py-1.5 bg-slate-50 flex items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-extrabold text-slate-950 leading-tight truncate">
                  {isBlank ? 'เครื่องจักร: _______________________' : machineName || 'ไม่ระบุชื่อเครื่อง'}
                </div>
                <div className="text-[9.5px] font-mono text-slate-600 mt-0.5 truncate">
                  {isBlank
                    ? 'Code: ____________  Ticket: __________'
                    : `Code: ${machineCode}${ticketNo ? ` · ${ticketNo}` : ''}`}
                </div>
              </div>
              {showQrCode && !isBlank && machine && (
                <div className="p-0.5 bg-white border border-slate-300 rounded-xs shrink-0">
                  <QRCodeSVG value={qrValue} size={compact ? 32 : 38} level="L" />
                </div>
              )}
            </div>
          </div>

          {layoutStyle === 'classic_4tier' ? (
            /* ============================================================
               CLASSIC 4-TIER HANGING TAG (Faithful 1:1 to User Reference)
               ============================================================ */
            <div className="px-2.5 pb-2.5 flex flex-col">
              {/* Tier 1: REPAIRED */}
              <div className={compact ? 'py-1.5' : 'py-2'}>
                <div className="text-center leading-none">
                  <div className={`${compact ? 'text-[20px]' : 'text-[24px]'} font-black text-slate-950 tracking-tight`}>
                    ซ่อมแซมแล้ว
                  </div>
                  <div className={`${compact ? 'text-[17px]' : 'text-[21px]'} font-black text-slate-950 tracking-wide mt-0.5`}>
                    REPAIRED
                  </div>
                </div>
                <div className="mt-2 space-y-1.5 px-1 text-[11px] font-bold text-slate-900">
                  <div className="flex items-end gap-1.5">
                    <span className="shrink-0">By</span>
                    <div className="flex-1 border-b border-slate-900 pb-0.5 text-[10px] font-semibold text-slate-700 min-h-[14px]">
                      {isBlank ? '' : ''}
                    </div>
                  </div>
                  <div className="flex items-end gap-1.5">
                    <span className="shrink-0">Date</span>
                    <div className="flex-1 border-b border-slate-900 pb-0.5 text-[10px] font-semibold text-slate-700 min-h-[14px]">
                      {isBlank ? '' : ''}
                    </div>
                  </div>
                </div>
              </div>

              {/* Perforation Line 1 */}
              <div className="border-t-[3px] border-dashed border-slate-900 my-1.5" />

              {/* Tier 2: RED ALERT BLOCK (Primary: กำลังซ่อมแซม / รอซ่อมแซม) */}
              <div
                className="bg-red-600 text-white text-center px-2 py-3 rounded-[1px]"
                style={{ backgroundColor: '#dc2626' }}
              >
                <div className={`${compact ? 'text-[21px]' : 'text-[25px]'} font-black leading-tight tracking-tight`}>
                  {redTitleTh}
                </div>
                <div className={`${compact ? 'text-[14px]' : 'text-[17px]'} font-black tracking-wide mt-1`}>
                  {redTitleEn}
                </div>
                {!isBlank && ticketNo && (
                  <div className="mt-1 text-[9.5px] font-mono font-bold text-red-100">
                    {ticketNo} · {primaryTech}
                  </div>
                )}
              </div>

              {/* Perforation Line 2 */}
              <div className="border-t-[3px] border-dashed border-slate-900 my-1.5" />

              {/* Tier 3: REPAIRED (Second Tear-off Stub) */}
              <div className={compact ? 'py-1.5' : 'py-2'}>
                <div className="text-center leading-none">
                  <div className={`${compact ? 'text-[20px]' : 'text-[24px]'} font-black text-slate-950 tracking-tight`}>
                    ซ่อมแซมแล้ว
                  </div>
                  <div className={`${compact ? 'text-[17px]' : 'text-[21px]'} font-black text-slate-950 tracking-wide mt-0.5`}>
                    REPAIRED
                  </div>
                </div>
                <div className="mt-2 space-y-1.5 px-1 text-[11px] font-bold text-slate-900">
                  <div className="flex items-end gap-1.5">
                    <span className="shrink-0">By</span>
                    <div className="flex-1 border-b border-slate-900 min-h-[14px]" />
                  </div>
                  <div className="flex items-end gap-1.5">
                    <span className="shrink-0">Date</span>
                    <div className="flex-1 border-b border-slate-900 min-h-[14px]" />
                  </div>
                </div>
              </div>

              {/* Perforation Line 3 */}
              <div className="border-t-[3px] border-dashed border-slate-900 my-1.5" />

              {/* Tier 4: Bottom Red Stub */}
              <div
                className="bg-red-600 text-white text-center px-2 py-3 rounded-[1px]"
                style={{ backgroundColor: '#dc2626' }}
              >
                <div className={`${compact ? 'text-[21px]' : 'text-[25px]'} font-black leading-tight tracking-tight`}>
                  รอซ่อมแซม
                </div>
                <div className={`${compact ? 'text-[13.5px]' : 'text-[16px]'} font-black tracking-wide mt-1`}>
                  REPAIR REQUIRED
                </div>
              </div>
            </div>
          ) : (
            /* ============================================================
               KOCH DETAILED 2-SECTION TEAR-OFF TAG (Default Industrial Tag)
               ============================================================ */
            <div className="px-2.5 pb-2.5 flex flex-col">
              {/* Upper White Section: REPAIRED (Revealed after bottom red stub is torn off) */}
              <div className={compact ? 'py-1.5 px-1' : 'py-2.5 px-1'}>
                <div className="text-center leading-none">
                  <div className={`${compact ? 'text-[22px]' : 'text-[26px]'} font-black text-slate-950 tracking-tight`}>
                    ซ่อมแซมแล้ว
                  </div>
                  <div className={`${compact ? 'text-[18px]' : 'text-[22px]'} font-black text-slate-950 tracking-wider mt-0.5`}>
                    REPAIRED
                  </div>
                </div>

                <div className="mt-2.5 space-y-2 text-[11px] font-bold text-slate-900">
                  <div className="flex items-end gap-1.5">
                    <span className="shrink-0">By</span>
                    <div className="flex-1 border-b border-slate-900 pb-0.5 text-[10.5px] font-semibold text-slate-700 min-h-[16px]">
                      {/* Always left clear to sign on completion, with subtle placeholder hint */}
                    </div>
                  </div>
                  <div className="flex items-end gap-1.5">
                    <span className="shrink-0">Date</span>
                    <div className="flex-1 border-b border-slate-900 pb-0.5 text-[10.5px] font-semibold text-slate-700 min-h-[16px]" />
                  </div>
                  <div className="flex items-end justify-between gap-2 text-[9.5px] font-semibold text-slate-600 pt-0.5">
                    <span>
                      หัวหน้าฝ่ายรับรอง:{' '}
                      <strong className="text-slate-900">
                        {isBlank ? '__________________' : DEFAULT_SUPERVISOR_NAME}
                      </strong>
                    </span>
                  </div>
                </div>
              </div>

              {/* Dashed Tear-Off Perforation Line */}
              <div className="my-2 relative flex items-center justify-center">
                <div className="w-full border-t-[3px] border-dashed border-slate-900" />
                <span className="absolute bg-white px-2 text-[8.5px] font-extrabold text-slate-700 tracking-wide">
                  ✂ ฉีกส่วนล่างออกเมื่อซ่อมเสร็จ
                </span>
              </div>

              {/* Lower Crimson Alert Block: UNDER REPAIR / REPAIR REQUIRED */}
              <div
                className="bg-red-600 text-white px-3 py-3.5 rounded-[2px] flex flex-col gap-2"
                style={{ backgroundColor: '#dc2626' }}
              >
                {/* High-Impact Status Headline */}
                <div className="text-center border-b border-red-400/70 pb-2">
                  <div className={`${compact ? 'text-[24px]' : 'text-[28px]'} font-black leading-tight tracking-tight`}>
                    {redTitleTh}
                  </div>
                  <div className={`${compact ? 'text-[16px]' : 'text-[19px]'} font-black tracking-wider mt-0.5`}>
                    {redTitleEn}
                  </div>
                  <div className="mt-1.5 inline-block bg-slate-950 text-amber-300 text-[9px] font-extrabold px-2.5 py-0.5 tracking-wide rounded-xs">
                    {redSubWarning}
                  </div>
                </div>

                {/* Repair Work Details Box */}
                <div className="bg-white text-slate-950 rounded-xs p-2.5 space-y-1.5 text-[10.5px]">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-1">
                    <span className="font-extrabold text-red-700 text-[10px]">
                      {isBlank ? 'เลขใบแจ้งซ่อม: ________________' : `ใบแจ้งซ่อม: ${ticketNo || 'งานซ่อมหน้างาน'}`}
                    </span>
                    {!isBlank && requestDateDisplay && (
                      <span className="font-mono text-[9.5px] font-bold text-slate-600 shrink-0 tabular-nums">
                        {requestDateDisplay}
                      </span>
                    )}
                  </div>

                  <div>
                    <div className="text-[9px] font-bold text-slate-500 uppercase">
                      อาการเสีย / รายละเอียดการซ่อม (Problem / Work):
                    </div>
                    {isBlank ? (
                      <div className="space-y-2.5 pt-2">
                        <div className="border-b border-slate-400" />
                        <div className="border-b border-slate-400" />
                      </div>
                    ) : (
                      <div className="font-bold text-slate-900 leading-snug mt-0.5 line-clamp-3 min-h-[30px]">
                        {issueText || 'อยู่ระหว่างตรวจเช็คและซ่อมบำรุงเครื่องจักรตามมาตรฐานฝ่ายซ่อมบำรุง'}
                      </div>
                    )}
                  </div>

                  <div className="pt-1 border-t border-slate-200 flex items-center justify-between gap-2 text-[9.5px]">
                    <div className="truncate">
                      <span className="text-slate-500">ช่างซ่อม: </span>
                      <strong className="text-slate-950">
                        {isBlank ? '__________________' : primaryTech}
                      </strong>
                    </div>
                    <div className="shrink-0 font-mono text-[9px] font-bold text-red-700">
                      {isBlank ? 'วันที่: ___/___/___' : statusPillLabel.replace('สถานะ: ', '')}
                    </div>
                  </div>
                </div>

                {/* Footer Lockout Reminder */}
                <div className="text-center text-[9px] font-bold text-red-50 leading-tight">
                  ห้ามปลดป้ายนี้โดยไม่ได้รับอนุญาตจากฝ่ายซ่อมบำรุง (KOCH Maintenance)
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
   MODAL: QUICK PRINT / PDF FOR SINGLE OR MULTIPLE UNDER-REPAIR MACHINES
   ============================================================================ */

export interface RepairTagTarget {
  machine: MachineAsset;
  activeTickets: MaintenanceTicket[];
}

interface RepairStatusTagModalProps {
  targets: RepairTagTarget[];
  onClose: () => void;
}

export const RepairStatusTagModal: React.FC<RepairStatusTagModalProps> = ({
  targets,
  onClose
}) => {
  const isSingle = targets.length === 1;
  const singleTarget = isSingle ? targets[0] : null;
  const initialVariant: RepairTagStatusVariant = singleTarget
    ? getDefaultRepairTagStatus(singleTarget.machine, singleTarget.activeTickets)
    : 'under_repair';

  const [statusVariant, setStatusVariant] = useState<RepairTagStatusVariant>(initialVariant);
  const [layoutStyle, setLayoutStyle] = useState<RepairTagLayoutStyle>('koch_detailed');
  const [isBlank, setIsBlank] = useState(false);
  const [showQrCode, setShowQrCode] = useState(true);
  const [showCutLines, setShowCutLines] = useState(true);
  const [copiesPerMachine, setCopiesPerMachine] = useState<1 | 2>(1);
  const [customNote, setCustomNote] = useState(
    singleTarget?.activeTickets[0]?.problemDescription || ''
  );
  const [customTechnician, setCustomTechnician] = useState(
    singleTarget?.activeTickets[0]?.technicians?.find((t) => t && t.trim() !== '') ||
      DEFAULT_INSPECTOR_NAME
  );
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  const printContainerRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef<(HTMLDivElement | null)[]>([]);

  const expandedItems = useMemo(() => {
    if (copiesPerMachine === 1) return targets;
    return targets.flatMap((item) => [item, item]);
  }, [targets, copiesPerMachine]);

  // 2 hanging tags side-by-side per A4 landscape/portrait?
  // 2 vertical hanging tags side-by-side on A4 Portrait (each ~95mm x 240mm) gives authentic large readable hanging tags!
  const a4Pages = useMemo(() => {
    const chunks: RepairTagTarget[][] = [];
    for (let i = 0; i < expandedItems.length; i += 2) {
      chunks.push(expandedItems.slice(i, i + 2));
    }
    return chunks;
  }, [expandedItems]);

  const handlePrint = () => {
    const title = singleTarget
      ? `ป้ายกำลังซ่อม_${singleTarget.machine.tagCode || singleTarget.machine.code}`
      : 'ป้ายกำลังซ่อมเครื่องจักร_KOCH';
    printElementOnly(printContainerRef.current, title, 'portrait');
  };

  const handleExportPdf = async () => {
    const validEls = pageRefs.current
      .slice(0, a4Pages.length)
      .filter((el): el is HTMLDivElement => Boolean(el));
    if (validEls.length === 0) return;

    setIsExportingPdf(true);
    try {
      const fileName = singleTarget
        ? `ป้ายTagกำลังซ่อม_${singleTarget.machine.tagCode || singleTarget.machine.code}.pdf`
        : `ป้ายTagกำลังซ่อม_KOCH_${targets.length}เครื่อง.pdf`;
      await exportPagesToPdf(validEls, fileName, {
        orientation: 'portrait',
        fitToOnePage: true,
        marginMm: 6
      });
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-white w-full max-w-5xl rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[94vh] my-auto">
        {/* Modal Header */}
        <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 bg-red-600 rounded-xl shrink-0">
              <Tag className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h3 className="font-extrabold text-sm sm:text-base text-white truncate">
                {singleTarget
                  ? `ป้าย Tag แขวนหน้าเครื่องกำลังซ่อม — [${singleTarget.machine.tagCode || singleTarget.machine.code}] ${singleTarget.machine.name}`
                  : `พิมพ์ป้าย Tag แขวนเครื่องกำลังซ่อมทั้งหมด (${targets.length} เครื่อง)`}
              </h3>
              <p className="text-xs text-slate-300 mt-0.5">
                ป้ายแขวนสถานะเครื่องจักรมาตรฐานโรงงาน (ตัดตามเส้นประ เจาะรูแขวนหน้าเครื่อง และฉีกส่วนล่างออกเมื่อซ่อมเสร็จ)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition cursor-pointer shrink-0"
            aria-label="ปิดหน้าต่าง"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Customization Controls Bar */}
        <div className="bg-slate-50 border-b border-slate-200 px-5 py-3.5 space-y-3 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {/* Status Type Selector */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-slate-600 mr-1">ข้อความป้ายแดง:</span>
              <button
                type="button"
                onClick={() => setStatusVariant('under_repair')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                  statusVariant === 'under_repair'
                    ? 'bg-red-600 text-white border-red-600 shadow-2xs'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>กำลังซ่อมแซม (UNDER REPAIR)</span>
              </button>
              <button
                type="button"
                onClick={() => setStatusVariant('repair_required')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer flex items-center gap-1.5 ${
                  statusVariant === 'repair_required'
                    ? 'bg-red-600 text-white border-red-600 shadow-2xs'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>รอซ่อมแซม (REPAIR REQUIRED)</span>
              </button>
            </div>

            {/* Layout Style Selector */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-slate-600 mr-1">รูปแบบป้าย:</span>
              <button
                type="button"
                onClick={() => setLayoutStyle('koch_detailed')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                  layoutStyle === 'koch_detailed'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                แบบมีรายละเอียดใบแจ้งซ่อม
              </button>
              <button
                type="button"
                onClick={() => setLayoutStyle('classic_4tier')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                  layoutStyle === 'classic_4tier'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                แบบ 4 ช่องตามตัวอย่าง (ซ้ำ 2 ชุด)
              </button>
            </div>
          </div>

          {/* Secondary Options + Optional Editable Note for single machine */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setIsBlank((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer flex items-center gap-1.5 ${
                  isBlank
                    ? 'bg-amber-100 text-amber-900 border-amber-400'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>{isBlank ? 'แบบฟอร์มเปล่า (เขียนหน้างาน)' : 'กรอกข้อมูลอัตโนมัติ'}</span>
              </button>

              <button
                type="button"
                onClick={() => setCopiesPerMachine((c) => (c === 1 ? 2 : 1))}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer flex items-center gap-1.5 ${
                  copiesPerMachine === 2
                    ? 'bg-blue-50 text-blue-800 border-blue-300'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                }`}
              >
                <Copy className="w-3.5 h-3.5" />
                <span>{copiesPerMachine === 2 ? 'พิมพ์ 2 ป้าย / เครื่อง (หน้า-หลัง)' : '1 ป้าย / เครื่อง'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowQrCode((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer flex items-center gap-1.5 ${
                  showQrCode
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                    : 'bg-white text-slate-500 border-slate-300'
                }`}
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>QR สแกนเครื่อง</span>
              </button>

              <button
                type="button"
                onClick={() => setShowCutLines((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer flex items-center gap-1.5 ${
                  showCutLines
                    ? 'bg-slate-200 text-slate-900 border-slate-400'
                    : 'bg-white text-slate-500 border-slate-300'
                }`}
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>เส้นประตัดป้าย</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportPdf}
                disabled={isExportingPdf}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-xs transition cursor-pointer"
              >
                {isExportingPdf ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                <span>{isExportingPdf ? 'กำลังสร้าง PDF...' : `บันทึก PDF (${a4Pages.length} หน้า)`}</span>
              </button>

              <button
                type="button"
                onClick={handlePrint}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-xs transition cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>พิมพ์ป้ายแขวน ({expandedItems.length} ป้าย)</span>
              </button>
            </div>
          </div>

          {/* Single-Machine Quick Edit Fields (symptom & technician) */}
          {singleTarget && !isBlank && layoutStyle === 'koch_detailed' && (
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-2 border-t border-slate-200">
              <div className="sm:col-span-8">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  อาการเสีย / ข้อความบนป้าย (แก้ไขก่อนพิมพ์ได้):
                </label>
                <input
                  type="text"
                  value={customNote}
                  onChange={(e) => setCustomNote(e.target.value)}
                  placeholder="ระบุอาการเสียหรือขั้นตอนที่กำลังซ่อม..."
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-1.5 focus:outline-hidden focus:border-red-500"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  ช่างผู้รับผิดชอบ:
                </label>
                <input
                  type="text"
                  value={customTechnician}
                  onChange={(e) => setCustomTechnician(e.target.value)}
                  className="w-full text-xs bg-white border border-slate-300 rounded-lg px-3 py-1.5 focus:outline-hidden focus:border-red-500"
                />
              </div>
            </div>
          )}
        </div>

        {/* Scrollable Printable Preview Area */}
        <div className="flex-1 overflow-y-auto bg-slate-200/80 p-4 sm:p-6">
          <div ref={printContainerRef} className="space-y-6 print:space-y-0">
            {a4Pages.map((pageTargets, pageIdx) => (
              <div
                key={pageIdx}
                style={{
                  breakAfter: pageIdx < a4Pages.length - 1 ? 'page' : 'auto',
                  pageBreakAfter: pageIdx < a4Pages.length - 1 ? 'always' : 'auto'
                }}
              >
                <div className="flex items-center justify-between text-xs text-slate-600 max-w-[794px] mx-auto mb-1.5 px-1 no-print print:hidden">
                  <span className="font-bold">
                    แผ่นที่ {pageIdx + 1} / {a4Pages.length} ({pageTargets.length} ป้ายแขวน)
                  </span>
                  <span className="font-mono text-[11px]">A4 แนวตั้ง (2 ป้ายแขวนขนาดมาตรฐานต่อแผ่น)</span>
                </div>

                <div
                  ref={(el) => {
                    pageRefs.current[pageIdx] = el;
                  }}
                  className="w-full max-w-[794px] mx-auto bg-white p-5 sm:p-6 border border-slate-300 shadow-sm print:shadow-none print:border-none print:p-2 text-slate-950"
                >
                  {/* Sheet Header */}
                  <div className="flex items-center justify-between text-[10px] text-slate-500 border-b border-slate-200 pb-2 mb-5">
                    <span className="font-bold text-slate-800">
                      KOCH PACKAGING — ป้าย Tag แขวนแจ้งสถานะเครื่องจักรกำลังซ่อม / รอซ่อมแซม (REPAIR STATUS HANGING TAG)
                    </span>
                    <span className="font-mono">FM-MN01-03 · แผ่น {pageIdx + 1}/{a4Pages.length}</span>
                  </div>

                  {/* 2 Hanging Tags Side-by-Side */}
                  <div
                    className={`grid gap-6 items-start justify-items-center ${
                      pageTargets.length === 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-2'
                    }`}
                  >
                    {pageTargets.map((item, idx) => {
                      const activeTicket = item.activeTickets[0] || null;
                      const itemVariant = singleTarget
                        ? statusVariant
                        : statusVariant;
                      return (
                        <div key={`${item.machine.id}-${idx}`} className="w-full max-w-[345px]">
                          <RepairStatusTagVisual
                            machine={item.machine}
                            ticket={activeTicket}
                            statusVariant={itemVariant}
                            layoutStyle={layoutStyle}
                            isBlank={isBlank}
                            showQrCode={showQrCode}
                            showCutLines={showCutLines}
                            customNote={singleTarget ? customNote : undefined}
                            customTechnician={singleTarget ? customTechnician : undefined}
                          />
                        </div>
                      );
                    })}
                  </div>

                  {/* Cutting & Hanging Instructions Footer */}
                  <div className="mt-5 pt-2.5 border-t border-slate-200 flex items-center justify-between text-[9.5px] text-slate-500">
                    <span>
                      วิธีใช้งาน: ตัดตามขอบป้าย เคลือบพลาสติกใส เจาะรูวงกลมด้านบนเพื่อคล้องสายรัด/เชือกแขวนที่สวิตช์ควบคุมหน้าเครื่องจักร
                    </span>
                    <span className="font-mono shrink-0 ml-2">หัวหน้าฝ่าย: {DEFAULT_SUPERVISOR_NAME}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
