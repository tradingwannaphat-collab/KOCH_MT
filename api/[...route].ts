import type { IncomingMessage, ServerResponse } from 'http';
import {
  getCollection,
  setCollection,
  getStorageStatus,
  type CollectionKey
} from './_lib/redisStore';
import { initialTickets } from '../src/data/initialTickets';
import { initialMachines } from '../src/data/initialMachines';
import {
  initialInspectionSheets,
  createEmptyMonthSheet,
  generateInitialCheckSheets
} from '../src/data/initialInspections';
import { initialBOMItems } from '../src/data/initialBOM';
import { initialSpareParts, initialStockTransactions } from '../src/data/initialSpareParts';
import { initialAnnualPMPlans, generateMachineAnnualPlan } from '../src/data/initialPMPlans';
import { initialPdmReadings } from '../src/data/initialPdmReadings';
import type { MaintenanceTicket, ProgressLog, MachineAsset } from '../src/types/ticket';
import type { MachineMonthlyCheckSheet } from '../src/types/inspection';
import type { MachineBOMItem, BOMChangeLog } from '../src/types/bom';
import type { SparePartItemMaster, StockTransaction } from '../src/types/sparePart';
import type { MachineAnnualPMPlan } from '../src/types/pm';
import type { ConditionReading } from '../src/types/pdm';
import {
  DATA_START_MONTH_STR,
  DATA_START_LABEL_TH,
  DEFAULT_INSPECTOR_NAME,
  DEFAULT_SUPERVISOR_NAME,
  clampMonthStrToStart,
  clampYearToStart,
  clampDateStrToStart,
  isBeforeDataStartYearMonth,
  sanitizeTickets,
  sanitizeInspectionSheets,
  sanitizePMPlans,
  sanitizePdmReadings,
  sanitizeBOMItems,
  sanitizeSpareParts,
  sanitizeStockTransactions
} from '../src/utils/periodConfig';

interface VercelRequest extends IncomingMessage {
  query?: Record<string, string | string[] | undefined>;
  body?: any;
}

interface VercelResponse extends ServerResponse {
  status: (code: number) => VercelResponse;
  json: (data: any) => void;
  send: (data: any) => void;
}

function sendJson(res: VercelResponse, statusCode: number, payload: any) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.statusCode = statusCode;
  res.end(JSON.stringify(payload));
}

async function parseJsonBody(req: VercelRequest): Promise<any> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      try {
        return JSON.parse(req.body);
      } catch {
        return {};
      }
    }
    return req.body;
  }

  return await new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function getRouteSegments(req: VercelRequest): string[] {
  const rawUrl = req.url || '/';
  const urlObj = new URL(rawUrl, 'http://localhost');
  const pathname = urlObj.pathname.replace(/^\/api\/?/, '').replace(/\/+$/, '');
  return pathname ? pathname.split('/').map((s) => decodeURIComponent(s)) : [];
}

function getQueryParam(req: VercelRequest, key: string): string | undefined {
  const rawUrl = req.url || '/';
  const urlObj = new URL(rawUrl, 'http://localhost');
  const val = urlObj.searchParams.get(key);
  return val ?? undefined;
}

const VALID_COLLECTIONS = new Set<CollectionKey>([
  'tickets',
  'machines',
  'inspections',
  'bomItems',
  'spareParts',
  'stockTransactions',
  'pmPlans',
  'pdmReadings'
]);

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const method = (req.method || 'GET').toUpperCase();
  const segments = getRouteSegments(req);
  const [resource, id, subAction, subId] = segments;

  try {
    // ==========================================
    // Health & Storage Status
    // ==========================================
    if (resource === 'health' && method === 'GET') {
      const status = await getStorageStatus();
      return sendJson(res, 200, { success: true, ...status });
    }

    // Serverless SSE endpoint: close cleanly without 404/HTML so client uses live polling fallback seamlessly
    if (resource === 'events' && method === 'GET') {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.statusCode = 200;
      res.end(
        `event: connected\ndata: ${JSON.stringify({ mode: 'serverless-redis', timestamp: new Date().toISOString() })}\n\n`
      );
      return;
    }

    // ==========================================
    // SPARE PARTS (/api/spare-parts)
    // ==========================================
    if (resource === 'spare-parts') {
      const { data: rawParts } = await getCollection<SparePartItemMaster[]>(
        'spareParts',
        () => JSON.parse(JSON.stringify(initialSpareParts))
      );
      const { data: rawTx } = await getCollection<StockTransaction[]>(
        'stockTransactions',
        () => JSON.parse(JSON.stringify(initialStockTransactions))
      );
      let spareParts = sanitizeSpareParts(rawParts, initialSpareParts);
      let stockTransactions = sanitizeStockTransactions(rawTx, initialStockTransactions);

      if (!id && method === 'GET') {
        return sendJson(res, 200, {
          success: true,
          count: spareParts.length,
          spareParts,
          transactions: stockTransactions
        });
      }

      if (!id && method === 'POST') {
        const body = await parseJsonBody(req);
        const {
          partNo,
          name,
          spec = '-',
          category = 'consumable',
          categoryLabel = 'วัสดุสิ้นเปลือง',
          compatibleMachines = ['all'],
          compatibleMachineNames = 'ทุกเครื่องจักร',
          stockQty = 0,
          minStock = 2,
          unit = 'ชิ้น',
          location = 'Shelf A-01',
          unitPrice = 0,
          supplier = '',
          leadTimeDays = 3,
          imageUrl,
          notes = ''
        } = body || {};

        if (!partNo || !name) {
          return sendJson(res, 400, { success: false, message: 'กรุณาระบุรหัสอะไหล่ (Part No) และชื่ออะไหล่' });
        }

        const qty = Math.max(0, Number(stockQty) || 0);
        const min = Math.max(0, Number(minStock) || 0);
        const status: 'in_stock' | 'low_stock' | 'out_of_stock' =
          qty <= 0 ? 'out_of_stock' : qty <= min ? 'low_stock' : 'in_stock';

        const requestedId = typeof body?.id === 'string' && body.id.trim() ? body.id.trim() : '';
        const resolvedId =
          requestedId && !spareParts.some((p) => p.id === requestedId)
            ? requestedId
            : `sp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

        const now = new Date();
        const newPart: SparePartItemMaster = {
          id: resolvedId,
          partNo: String(partNo).trim().toUpperCase(),
          name: String(name).trim(),
          spec: String(spec).trim(),
          category,
          categoryLabel,
          compatibleMachines: Array.isArray(compatibleMachines) ? compatibleMachines : [compatibleMachines],
          compatibleMachineNames: String(compatibleMachineNames || 'ทุกเครื่องจักร'),
          stockQty: qty,
          minStock: min,
          unit: String(unit || 'ชิ้น'),
          location: String(location || '').trim(),
          unitPrice: Math.max(0, Number(unitPrice) || 0),
          supplier: String(supplier || '').trim(),
          leadTimeDays: Math.max(0, Number(leadTimeDays) || 3),
          status,
          imageUrl: typeof imageUrl === 'string' && imageUrl.trim() ? imageUrl.trim() : undefined,
          notes: String(notes || '').trim(),
          lastRestockedDate: qty > 0 ? now.toISOString().split('T')[0] : undefined,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString()
        };

        spareParts = [newPart, ...spareParts.filter((p) => p.id !== newPart.id)];
        await setCollection('spareParts', spareParts);
        return sendJson(res, 200, { success: true, sparePart: newPart });
      }

      if (id && !subAction && method === 'PUT') {
        const body = await parseJsonBody(req);
        const index = spareParts.findIndex((p) => p.id === id);
        if (index === -1) {
          return sendJson(res, 404, { success: false, message: 'ไม่พบรายการสแปร์พาร์ท' });
        }
        const current = spareParts[index];
        const updatedQty = body?.stockQty !== undefined ? Math.max(0, Number(body.stockQty) || 0) : current.stockQty;
        const updatedMin = body?.minStock !== undefined ? Math.max(0, Number(body.minStock) || 0) : current.minStock;
        const status: 'in_stock' | 'low_stock' | 'out_of_stock' =
          updatedQty <= 0 ? 'out_of_stock' : updatedQty <= updatedMin ? 'low_stock' : 'in_stock';

        spareParts[index] = {
          ...current,
          ...body,
          id: current.id,
          stockQty: updatedQty,
          minStock: updatedMin,
          status,
          updatedAt: new Date().toISOString()
        };
        await setCollection('spareParts', spareParts);
        return sendJson(res, 200, { success: true, sparePart: spareParts[index] });
      }

      if (id && !subAction && method === 'DELETE') {
        const index = spareParts.findIndex((p) => p.id === id);
        if (index === -1) {
          return sendJson(res, 404, { success: false, message: 'ไม่พบรายการสแปร์พาร์ท' });
        }
        const [deleted] = spareParts.splice(index, 1);
        await setCollection('spareParts', spareParts);
        return sendJson(res, 200, { success: true, deleted });
      }

      if (id && subAction === 'stock' && method === 'POST') {
        const body = await parseJsonBody(req);
        const index = spareParts.findIndex((p) => p.id === id);
        if (index === -1) {
          return sendJson(res, 404, { success: false, message: 'ไม่พบรายการสแปร์พาร์ท' });
        }

        const part = { ...spareParts[index] };
        const { type, quantity, referenceTicketNo, machineCode, operator, notes } = body || {};
        const changeQty = Math.abs(Number(quantity) || 1);

        let newQty = part.stockQty;
        if (type === 'in') newQty += changeQty;
        else if (type === 'out') newQty = Math.max(0, newQty - changeQty);
        else if (type === 'adjust') newQty = Math.max(0, Number(quantity) || 0);

        const status: 'in_stock' | 'low_stock' | 'out_of_stock' =
          newQty <= 0 ? 'out_of_stock' : newQty <= part.minStock ? 'low_stock' : 'in_stock';

        const now = new Date();
        const currentDate = now.toISOString().split('T')[0];
        const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

        part.stockQty = newQty;
        part.status = status;
        if (type === 'in') part.lastRestockedDate = currentDate;
        if (type === 'out') part.lastUsedDate = currentDate;
        part.updatedAt = now.toISOString();
        spareParts[index] = part;

        const tx: StockTransaction = {
          id: `tx-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          sparePartId: part.id,
          partNo: part.partNo,
          partName: part.name,
          type: type || 'out',
          quantity: changeQty,
          balanceAfter: newQty,
          date: currentDate,
          time: currentTime,
          referenceTicketNo,
          machineCode,
          operator: operator || 'ช่างซ่อมบำรุง',
          notes: notes || (type === 'in' ? 'รับของเข้าสต๊อก' : 'เบิกอะไหล่ใช้งาน')
        };

        stockTransactions = [tx, ...stockTransactions];
        await Promise.all([
          setCollection('spareParts', spareParts),
          setCollection('stockTransactions', stockTransactions)
        ]);
        return sendJson(res, 200, { success: true, sparePart: part, transaction: tx });
      }
    }

    // ==========================================
    // ANNUAL PM PLANS (/api/pm-plans)
    // ==========================================
    if (resource === 'pm-plans') {
      const { data: rawPlans } = await getCollection<MachineAnnualPMPlan[]>(
        'pmPlans',
        () => JSON.parse(JSON.stringify(initialAnnualPMPlans))
      );
      const pmPlans = sanitizePMPlans(rawPlans);

      if (!id && method === 'GET') {
        const year = clampYearToStart(parseInt(getQueryParam(req, 'year') || '2026', 10) || 2026);
        let plansForYear = pmPlans.filter((p) => p.year === year);
        if (plansForYear.length === 0) {
          const { data: machines } = await getCollection<MachineAsset[]>(
            'machines',
            () => JSON.parse(JSON.stringify(initialMachines))
          );
          const generated = machines.map((m) => generateMachineAnnualPlan(m, year));
          pmPlans.push(...generated);
          await setCollection('pmPlans', pmPlans);
          plansForYear = generated;
        }
        return sendJson(res, 200, { success: true, year, pmPlans: sanitizePMPlans(plansForYear) });
      }

      if (id && !subAction && method === 'PUT') {
        const body = await parseJsonBody(req);
        const index = pmPlans.findIndex((p) => p.id === id);
        if (index === -1) {
          return sendJson(res, 404, { success: false, message: 'PM Plan not found' });
        }
        pmPlans[index] = {
          ...pmPlans[index],
          ...body,
          id: pmPlans[index].id,
          updatedAt: new Date().toISOString()
        };
        await setCollection('pmPlans', pmPlans);
        return sendJson(res, 200, { success: true, plan: pmPlans[index] });
      }

      if (id && subAction === 'record-actual' && method === 'POST') {
        const body = await parseJsonBody(req);
        const index = pmPlans.findIndex((p) => p.id === id);
        if (index === -1) {
          return sendJson(res, 404, { success: false, message: 'PM Plan not found' });
        }
        const plan = pmPlans[index];
        const targetMonth = parseInt(String(body?.month), 10);
        if (isNaN(targetMonth) || targetMonth < 1 || targetMonth > 12) {
          return sendJson(res, 400, { success: false, message: 'Invalid month (1-12 required)' });
        }
        if (isBeforeDataStartYearMonth(plan.year, targetMonth)) {
          return sendJson(res, 400, {
            success: false,
            message: `ข้อมูลเริ่มต้นตั้งแต่ ${DATA_START_LABEL_TH} (${DATA_START_MONTH_STR}) เป็นต้นไป`
          });
        }

        const existingRecord = plan.months[targetMonth] || {
          month: targetMonth,
          monthLabel: `เดือน ${targetMonth}`,
          isPlanned: body?.isPlanned !== undefined ? Boolean(body.isPlanned) : true,
          status: 'planned' as const
        };

        const nextIsPlanned = body?.isPlanned !== undefined ? Boolean(body.isPlanned) : existingRecord.isPlanned;
        const nextStatus = !nextIsPlanned ? 'unplanned' : (body?.status || existingRecord.status || 'completed');

        let resolvedActualDate: string | undefined;
        if (nextStatus === 'unplanned' || nextStatus === 'planned') {
          resolvedActualDate = undefined;
        } else if (body?.actualDate !== undefined && body.actualDate !== null && String(body.actualDate).trim() !== '') {
          resolvedActualDate = String(body.actualDate);
        } else {
          resolvedActualDate = existingRecord.actualDate || new Date().toISOString().split('T')[0];
        }

        const updatedMonthRecord: any = {
          ...existingRecord,
          isPlanned: nextIsPlanned,
          plannedWeek: body?.plannedWeek !== undefined ? body.plannedWeek : existingRecord.plannedWeek,
          plannedDate: body?.plannedDate !== undefined ? body.plannedDate : existingRecord.plannedDate,
          plannedScope: body?.plannedScope !== undefined ? body.plannedScope : existingRecord.plannedScope,
          status: nextStatus,
          actualTechnicians:
            body?.actualTechnicians !== undefined ? body.actualTechnicians : existingRecord.actualTechnicians,
          supervisorName: body?.supervisorName !== undefined ? body.supervisorName : existingRecord.supervisorName,
          durationHours:
            body?.durationHours !== undefined ? parseFloat(String(body.durationHours)) : existingRecord.durationHours,
          findings: body?.findings !== undefined ? body.findings : existingRecord.findings,
          correctiveAction:
            body?.correctiveAction !== undefined ? body.correctiveAction : existingRecord.correctiveAction,
          replacedParts: body?.replacedParts !== undefined ? body.replacedParts : existingRecord.replacedParts,
          tasks: body?.tasks !== undefined ? body.tasks : existingRecord.tasks,
          notes: body?.notes !== undefined ? body.notes : existingRecord.notes
        };

        if (resolvedActualDate) {
          updatedMonthRecord.actualDate = resolvedActualDate;
        } else {
          delete updatedMonthRecord.actualDate;
        }

        plan.months[targetMonth] = updatedMonthRecord;
        plan.updatedAt = new Date().toISOString();
        pmPlans[index] = plan;
        await setCollection('pmPlans', pmPlans);
        return sendJson(res, 200, { success: true, plan, updatedMonth: targetMonth });
      }
    }

    // ==========================================
    // TICKETS (/api/tickets)
    // ==========================================
    if (resource === 'tickets') {
      const { data: rawTickets } = await getCollection<MaintenanceTicket[]>(
        'tickets',
        () => JSON.parse(JSON.stringify(initialTickets))
      );
      const tickets = sanitizeTickets(rawTickets, initialTickets);

      if (!id && method === 'GET') {
        const sorted = [...tickets].sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        return sendJson(res, 200, { success: true, tickets: sorted });
      }

      if (id && !subAction && method === 'GET') {
        const ticket = tickets.find((t) => t.id === id);
        if (!ticket) return sendJson(res, 404, { success: false, message: 'Ticket not found' });
        return sendJson(res, 200, { success: true, ticket });
      }

      if (!id && method === 'POST') {
        const body = await parseJsonBody(req);
        const now = new Date();
        const safeReqDate = clampDateStrToStart(body?.requestDate || now.toISOString().split('T')[0]);
        const [reqYear, reqMonth] = safeReqDate.split('-');
        const count = tickets.length + 1;
        const ticketNo = `MN-${reqYear}${reqMonth}-${String(count).padStart(3, '0')}`;
        const nowTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

        const newTicket: MaintenanceTicket = {
          id: body?.id || `ticket-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          ticketNo: body?.ticketNo || ticketNo,
          formCode: 'FM-MN01-03 Rev.00 Date 19/10/2026',
          requestDate: safeReqDate,
          requestTime: body?.requestTime || nowTime,
          requesterName: body?.requesterName || 'ไม่ระบุชื่อ',
          department: body?.department || 'ฝ่ายผลิต',
          category: body?.category || 'machine',
          machineNo: body?.machineNo || '',
          location: body?.location || '',
          urgency: body?.urgency || 'normal',
          problemDescription: body?.problemDescription || '',
          photos: Array.isArray(body?.photos) ? body.photos : [],
          requesterSign: {
            name: body?.requesterName || '',
            date: safeReqDate,
            time: body?.requestTime || nowTime,
            isSigned: true,
            signatureDataUrl: body?.requesterSignature || ''
          },
          receiverSign: { name: '', date: '', time: '', isSigned: false },
          status: 'pending',
          rootCause: 'lack_of_maintenance',
          rootCauseOtherText: '',
          rootCauseDetail: '',
          repairDetails: '',
          spareParts: [],
          startDate: '',
          startTime: '',
          endDate: '',
          endTime: '',
          durationText: '',
          technicians: [DEFAULT_INSPECTOR_NAME, DEFAULT_SUPERVISOR_NAME, ''],
          requesterApproval: { name: '', date: '', time: '', isSigned: false },
          technicianApproval: { name: '', date: '', time: '', isSigned: false },
          supervisorApproval: { name: '', date: '', time: '', isSigned: false },
          progressLogs: [
            {
              id: `p-${Date.now()}`,
              timestamp: `${now.toISOString().split('T')[0]} ${nowTime}`,
              author: body?.requesterName || 'ผู้แจ้งหน้างาน',
              role: 'ผู้แจ้งซ่อม',
              action: 'สร้างใบแจ้งซ่อมใหม่',
              notes: body?.problemDescription || 'แจ้งปัญหาหน้างานใหม่',
              statusChange: 'pending'
            }
          ],
          createdAt: now.toISOString(),
          updatedAt: now.toISOString()
        };

        tickets.unshift(newTicket);
        await setCollection('tickets', tickets);
        return sendJson(res, 201, { success: true, ticket: newTicket });
      }

      if (id && !subAction && method === 'PATCH') {
        const body = await parseJsonBody(req);
        const index = tickets.findIndex((t) => t.id === id);
        if (index === -1) return sendJson(res, 404, { success: false, message: 'Ticket not found' });
        tickets[index] = {
          ...tickets[index],
          ...body,
          id: tickets[index].id,
          updatedAt: new Date().toISOString()
        };
        await setCollection('tickets', tickets);
        return sendJson(res, 200, { success: true, ticket: tickets[index] });
      }

      if (id && subAction === 'progress' && !subId && method === 'POST') {
        const body = await parseJsonBody(req);
        const index = tickets.findIndex((t) => t.id === id);
        if (index === -1) return sendJson(res, 404, { success: false, message: 'Ticket not found' });
        const ticket = tickets[index];
        const now = new Date();
        const nowTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        const newLog: ProgressLog = {
          id: `p-${Date.now()}`,
          timestamp: `${now.toISOString().split('T')[0]} ${nowTime}`,
          author: body?.author || 'ช่างเทคนิคหน้างาน',
          role: body?.role || 'ช่างผู้ปฏิบัติงาน',
          action: body?.action || 'อัปเดตความคืบหน้าหน้างาน',
          notes: body?.notes || '',
          statusChange: body?.statusChange,
          photoUrl: body?.photoUrl
        };
        const updatedSchedule = { ...ticket };
        if (body?.statusChange === 'in_progress' && !ticket.startDate) {
          updatedSchedule.startDate = now.toISOString().split('T')[0];
          updatedSchedule.startTime = nowTime;
        }
        if (['completed', 'closed'].includes(body?.statusChange) && !ticket.endDate) {
          updatedSchedule.endDate = now.toISOString().split('T')[0];
          updatedSchedule.endTime = nowTime;
        }
        tickets[index] = {
          ...updatedSchedule,
          status: body?.statusChange || ticket.status,
          progressLogs: [...(ticket.progressLogs || []), newLog],
          updatedAt: now.toISOString()
        };
        await setCollection('tickets', tickets);
        return sendJson(res, 200, { success: true, ticket: tickets[index], log: newLog });
      }

      if (id && subAction === 'progress' && subId && method === 'DELETE') {
        const index = tickets.findIndex((t) => t.id === id);
        if (index === -1) return sendJson(res, 404, { success: false, message: 'Ticket not found' });
        tickets[index] = {
          ...tickets[index],
          progressLogs: (tickets[index].progressLogs || []).filter((l) => l.id !== subId),
          updatedAt: new Date().toISOString()
        };
        await setCollection('tickets', tickets);
        return sendJson(res, 200, { success: true, ticket: tickets[index] });
      }
    }

    // ==========================================
    // MACHINES (/api/machines)
    // ==========================================
    if (resource === 'machines') {
      if (id && subAction === 'bom' && method === 'GET') {
        const { data: rawBom } = await getCollection<MachineBOMItem[]>(
          'bomItems',
          () => JSON.parse(JSON.stringify(initialBOMItems))
        );
        const bomItems = sanitizeBOMItems(rawBom, initialBOMItems);
        const items = bomItems.filter(
          (b) => b.machineId === id || b.machineCode.toLowerCase() === id.toLowerCase()
        );
        return sendJson(res, 200, { success: true, count: items.length, bomItems: items });
      }

      const { data: machines } = await getCollection<MachineAsset[]>(
        'machines',
        () => JSON.parse(JSON.stringify(initialMachines))
      );

      if (!id && method === 'GET') {
        return sendJson(res, 200, { success: true, machines });
      }

      if (!id && method === 'POST') {
        const body = await parseJsonBody(req);
        if (!body?.code || !body?.name) {
          return sendJson(res, 400, { success: false, message: 'กรุณาระบุรหัสและชื่อเครื่องจักร' });
        }
        const existing = machines.find((m) => m.code.toUpperCase() === String(body.code).toUpperCase());
        if (existing) {
          return sendJson(res, 400, { success: false, message: `รหัสเครื่องจักร ${body.code} มีอยู่ในระบบแล้ว` });
        }
        const machineNo = Number(body.no) || machines.length + 1;
        const newMachine: MachineAsset = {
          id: body.id || `m-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          no: machineNo,
          tagCode: body.tagCode || `BS-${String(machineNo).padStart(2, '0')}`,
          code: String(body.code).trim().toUpperCase(),
          name: String(body.name).trim(),
          processName: String(body.processName || 'Cutting').trim(),
          category: body.category || 'machine',
          machineType: body.machineType || 'other',
          machineTypeLabel: body.machineTypeLabel || body.processName || 'Cutting',
          location: String(body.location || 'บางแสน BS').trim(),
          department: String(body.department || 'ฝ่ายผลิต').trim(),
          status: body.status || 'active',
          dimensions: String(body.dimensions || '').trim(),
          minMaxSheet: String(body.minMaxSheet || '').trim(),
          power: String(body.power || '').trim(),
          kwHp: String(body.kwHp || '').trim(),
          airWater: String(body.airWater || 'No').trim(),
          motorSpec: String(body.motorSpec || '').trim(),
          gearSpec: String(body.gearSpec || '').trim(),
          supplier: String(body.supplier || '').trim(),
          model: String(body.model || '-').trim(),
          serialNo: String(body.serialNo || '-').trim(),
          installationYear: String(body.installationYear || new Date().getFullYear()).trim(),
          notes: String(body.notes || '').trim(),
          imageUrl: body.imageUrl || undefined,
          createdAt: new Date().toISOString()
        };
        machines.push(newMachine);
        await setCollection('machines', machines);
        return sendJson(res, 201, { success: true, machine: newMachine });
      }

      if (id && method === 'PATCH') {
        const body = await parseJsonBody(req);
        const index = machines.findIndex((m) => m.id === id);
        if (index === -1) return sendJson(res, 404, { success: false, message: 'Machine not found' });
        machines[index] = { ...machines[index], ...body, id: machines[index].id };
        await setCollection('machines', machines);
        return sendJson(res, 200, { success: true, machine: machines[index] });
      }

      if (id && method === 'DELETE') {
        const index = machines.findIndex((m) => m.id === id);
        if (index === -1) return sendJson(res, 404, { success: false, message: 'Machine not found' });
        machines.splice(index, 1);
        await setCollection('machines', machines);
        return sendJson(res, 200, { success: true, message: 'Machine deleted successfully' });
      }
    }

    // ==========================================
    // INSPECTIONS (/api/inspections)
    // ==========================================
    if (resource === 'inspections') {
      const [{ data: rawInspections }, { data: rawPmPlans }, { data: machines }] = await Promise.all([
        getCollection<MachineMonthlyCheckSheet[]>(
          'inspections',
          () => JSON.parse(JSON.stringify(initialInspectionSheets))
        ),
        getCollection<MachineAnnualPMPlan[]>(
          'pmPlans',
          () => JSON.parse(JSON.stringify(initialAnnualPMPlans))
        ),
        getCollection<MachineAsset[]>(
          'machines',
          () => JSON.parse(JSON.stringify(initialMachines))
        )
      ]);
      const pmPlans = sanitizePMPlans(rawPmPlans);
      const inspections = sanitizeInspectionSheets(rawInspections, undefined, pmPlans);

      if (!id && method === 'GET') {
        const machineId = getQueryParam(req, 'machineId');
        const month = clampMonthStrToStart(getQueryParam(req, 'month') || DATA_START_MONTH_STR);

        if (machineId) {
          let sheet = inspections.find((s) => s.machineId === machineId && s.month === month);
          if (!sheet) {
            const matchedMachine = machines.find((m) => m.id === machineId);
            sheet = createEmptyMonthSheet(machineId, month, matchedMachine);
            inspections.push(sheet);
            await setCollection('inspections', inspections);
          }
          return sendJson(res, 200, { success: true, sheet, inspections: [sheet] });
        }

        let filtered = inspections.filter((s) => s.month === month);
        if (filtered.length === 0) {
          for (const m of machines) {
            inspections.push(createEmptyMonthSheet(m.id, month, m));
          }
          await setCollection('inspections', inspections);
          filtered = inspections.filter((s) => s.month === month);
        }
        return sendJson(res, 200, { success: true, inspections: filtered });
      }

      if (id === 'save-day' && method === 'POST') {
        const body = await parseJsonBody(req);
        const { machineId, month: rawMonth = DATA_START_MONTH_STR, day, results, inspectorName = '', supervisorName = '', notes = '' } = body || {};
        const month = clampMonthStrToStart(rawMonth);
        if (!machineId || !day || !results) {
          return sendJson(res, 400, { success: false, message: 'กรุณาระบุเครื่องจักร วันที่ และผลการตรวจ' });
        }
        let sheet = inspections.find((s) => s.machineId === machineId && s.month === month);
        if (!sheet) {
          sheet = createEmptyMonthSheet(machineId, month, machines.find((m) => m.id === machineId));
          inspections.push(sheet);
        }
        const existingTicketNos = sheet.days[day]?.ticketNos || {};
        sheet.days[day] = {
          day: Number(day),
          results,
          ticketNos: existingTicketNos,
          inspectorName: String(inspectorName).trim(),
          supervisorName: String(supervisorName).trim(),
          notes: String(notes).trim(),
          updatedAt: new Date().toISOString()
        };
        sheet.updatedAt = new Date().toISOString();
        await setCollection('inspections', inspections);
        return sendJson(res, 200, { success: true, sheet, dayRecord: sheet.days[day] });
      }

      if (id === 'toggle-cell' && method === 'POST') {
        const body = await parseJsonBody(req);
        const { machineId, month: rawMonth = DATA_START_MONTH_STR, day, itemNo, status } = body || {};
        const month = clampMonthStrToStart(rawMonth);
        let sheet = inspections.find((s) => s.machineId === machineId && s.month === month);
        if (!sheet) {
          sheet = createEmptyMonthSheet(machineId, month, machines.find((m) => m.id === machineId));
          inspections.push(sheet);
        }
        if (!sheet.days[day]) {
          sheet.days[day] = { day: Number(day), results: {}, ticketNos: {}, inspectorName: '', supervisorName: '', notes: '' };
        }
        if (!sheet.days[day].results) sheet.days[day].results = {};
        sheet.days[day].results[Number(itemNo)] = status;
        if (status === 'pass' || status === 'abnormal') {
          if (!sheet.days[day].inspectorName || sheet.days[day].inspectorName === '-') {
            sheet.days[day].inspectorName = DEFAULT_INSPECTOR_NAME;
          }
          if (!sheet.days[day].supervisorName || sheet.days[day].supervisorName === '-') {
            sheet.days[day].supervisorName = DEFAULT_SUPERVISOR_NAME;
          }
        } else if (status === 'off') {
          if (!sheet.days[day].inspectorName) sheet.days[day].inspectorName = '-';
          if (!sheet.days[day].supervisorName) sheet.days[day].supervisorName = '-';
        }
        sheet.days[day].updatedAt = new Date().toISOString();
        sheet.updatedAt = new Date().toISOString();
        await setCollection('inspections', inspections);
        return sendJson(res, 200, { success: true, sheet, day: sheet.days[day] });
      }

      if (id === 'update-items' && method === 'POST') {
        const body = await parseJsonBody(req);
        const { machineId, month: rawMonth = DATA_START_MONTH_STR, items } = body || {};
        const month = clampMonthStrToStart(rawMonth);
        if (!machineId || !Array.isArray(items) || items.length === 0) {
          return sendJson(res, 400, { success: false, message: 'กรุณาระบุ machineId และรายการข้อตรวจเช็ค' });
        }
        const sanitizedItems = items.map((it: any, idx: number) => ({
          no: idx + 1,
          description: String(it.description || `ข้อที่ ${idx + 1}`).trim(),
          criteria: String(it.criteria ?? 'ไม่แตกหัก , หลวมคลอน, พร้อมใช้งาน').trim(),
          frequency: String(it.frequency || 'D').trim(),
          repairTicketNo: String(it.repairTicketNo || '').trim(),
          time: String(it.time || '08:00').trim(),
          translations: it.translations || undefined,
          criteriaTranslations: it.criteriaTranslations || undefined
        }));
        let affectedSheet: MachineMonthlyCheckSheet | undefined;
        inspections.forEach((s) => {
          if (s.machineId === machineId) {
            s.items = sanitizedItems;
            s.updatedAt = new Date().toISOString();
            if (s.month === month) affectedSheet = s;
          }
        });
        if (!affectedSheet) {
          affectedSheet = createEmptyMonthSheet(machineId, month, machines.find((m) => m.id === machineId));
          affectedSheet.items = sanitizedItems;
          inspections.push(affectedSheet);
        }
        await setCollection('inspections', inspections);
        return sendJson(res, 200, { success: true, sheet: affectedSheet, items: sanitizedItems });
      }

      if (id && method === 'GET') {
        const sheet = inspections.find((s) => s.id === id);
        if (!sheet) return sendJson(res, 404, { success: false, message: 'Inspection sheet not found' });
        return sendJson(res, 200, { success: true, sheet });
      }

      if (id && method === 'PATCH') {
        const body = await parseJsonBody(req);
        const index = inspections.findIndex((s) => s.id === id);
        if (index === -1) return sendJson(res, 404, { success: false, message: 'Inspection sheet not found' });
        inspections[index] = {
          ...inspections[index],
          ...body,
          id: inspections[index].id,
          updatedAt: new Date().toISOString()
        };
        await setCollection('inspections', inspections);
        return sendJson(res, 200, { success: true, sheet: inspections[index] });
      }
    }

    // ==========================================
    // BOM (/api/bom)
    // ==========================================
    if (resource === 'bom') {
      const { data: rawBom } = await getCollection<MachineBOMItem[]>(
        'bomItems',
        () => JSON.parse(JSON.stringify(initialBOMItems))
      );
      const bomItems = sanitizeBOMItems(rawBom, initialBOMItems);

      if (!id && method === 'GET') {
        return sendJson(res, 200, { success: true, count: bomItems.length, bomItems });
      }

      if (!id && method === 'POST') {
        const body = await parseJsonBody(req);
        if (!body?.partName || !body?.machineCode) {
          return sendJson(res, 400, { success: false, message: 'กรุณาระบุชื่ออุปกรณ์ และรหัสเครื่องจักร' });
        }
        const lastReplacedDate = body.lastReplacedDate || new Date().toISOString().split('T')[0];
        const cycleDays = Number(body.replacementCycleDays) || 180;
        const nextDueDate = new Date(new Date(lastReplacedDate).getTime() + cycleDays * 86400000)
          .toISOString()
          .split('T')[0];
        const itemId = body.id || `bom-${Date.now()}`;
        const newItem: MachineBOMItem = {
          id: itemId,
          machineId: body.machineId || 'm-custom',
          machineCode: body.machineCode,
          machineTag: body.machineTag || '',
          machineName: body.machineName || '',
          partName: body.partName,
          partNo: body.partNo || '-',
          spec: body.spec || '-',
          category: body.category || 'mechanical',
          categoryLabel: body.categoryLabel || 'ชิ้นส่วนกลไก',
          quantity: Number(body.quantity) || 1,
          unit: body.unit || 'ชิ้น',
          replacementCycleDays: cycleDays,
          cycleLabel: body.cycleLabel || 'ทุก 6 เดือน',
          lastReplacedDate,
          nextDueDate,
          status: 'normal',
          supplier: body.supplier || '',
          notes: body.notes || '',
          changeHistory: [
            {
              id: `log-${Date.now()}`,
              bomItemId: itemId,
              replacedDate: lastReplacedDate,
              technician: DEFAULT_INSPECTOR_NAME,
              quantity: Number(body.quantity) || 1,
              reason: 'scheduled_pm',
              reasonLabel: 'บันทึกตั้งต้นข้อมูล BOM',
              notes: 'บันทึกข้อมูลอุปกรณ์เริ่มต้นประจำเครื่องจักร',
              createdAt: new Date().toISOString()
            }
          ],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        bomItems.unshift(newItem);
        await setCollection('bomItems', bomItems);
        return sendJson(res, 200, { success: true, bomItem: newItem });
      }

      if (id && subAction === 'replace' && method === 'POST') {
        const body = await parseJsonBody(req);
        const index = bomItems.findIndex((b) => b.id === id);
        if (index === -1) return sendJson(res, 404, { success: false, message: 'ไม่พบรายการ BOM นี้' });
        const item = bomItems[index];
        const replacedDate = body?.replacedDate || new Date().toISOString().split('T')[0];
        const cycleDays = item.replacementCycleDays || 180;
        const nextDueDate = new Date(new Date(replacedDate).getTime() + cycleDays * 86400000)
          .toISOString()
          .split('T')[0];
        const changeLog: BOMChangeLog = {
          id: `log-${Date.now()}`,
          bomItemId: id,
          replacedDate,
          technician: body?.technician || DEFAULT_INSPECTOR_NAME,
          quantity: Number(body?.quantity) || item.quantity || 1,
          reason: body?.reason || 'scheduled_pm',
          reasonLabel: body?.reasonLabel || 'ตามรอบบำรุงรักษาเชิงป้องกัน (PM)',
          notes: body?.notes || `เปลี่ยนอะไหล่ ${item.partName} ตามรอบ`,
          photoUrl: body?.photoUrl || undefined,
          ticketId: body?.ticketId || undefined,
          createdAt: new Date().toISOString()
        };
        item.lastReplacedDate = replacedDate;
        item.nextDueDate = nextDueDate;
        item.status = 'normal';
        item.changeHistory = [changeLog, ...(item.changeHistory || [])];
        item.updatedAt = new Date().toISOString();
        await setCollection('bomItems', bomItems);
        return sendJson(res, 200, { success: true, bomItem: item, changeLog });
      }

      if (id && !subAction && method === 'PUT') {
        const body = await parseJsonBody(req);
        const index = bomItems.findIndex((b) => b.id === id);
        if (index === -1) return sendJson(res, 404, { success: false, message: 'ไม่พบรายการ BOM' });
        bomItems[index] = { ...bomItems[index], ...body, id: bomItems[index].id, updatedAt: new Date().toISOString() };
        await setCollection('bomItems', bomItems);
        return sendJson(res, 200, { success: true, bomItem: bomItems[index] });
      }

      if (id && !subAction && method === 'DELETE') {
        const index = bomItems.findIndex((b) => b.id === id);
        if (index === -1) return sendJson(res, 404, { success: false, message: 'ไม่พบรายการ BOM' });
        const [deleted] = bomItems.splice(index, 1);
        await setCollection('bomItems', bomItems);
        return sendJson(res, 200, { success: true, deleted });
      }
    }

    // ==========================================
    // PDM READINGS (/api/pdm-readings)
    // ==========================================
    if (resource === 'pdm-readings') {
      const { data: rawPdm } = await getCollection<ConditionReading[]>(
        'pdmReadings',
        () => JSON.parse(JSON.stringify(initialPdmReadings))
      );
      let pdmReadings = sanitizePdmReadings(rawPdm, initialPdmReadings);

      if (!id && method === 'GET') {
        return sendJson(res, 200, { success: true, pdmReadings });
      }

      if (!id && method === 'POST') {
        const body = await parseJsonBody(req);
        const reading: ConditionReading = {
          ...body,
          id: body?.id || `pdm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        };
        pdmReadings.push(reading);
        await setCollection('pdmReadings', pdmReadings);
        return sendJson(res, 201, { success: true, reading });
      }

      if (id && method === 'DELETE') {
        pdmReadings = pdmReadings.filter((r) => r.id !== id);
        await setCollection('pdmReadings', pdmReadings);
        return sendJson(res, 200, { success: true });
      }
    }

    // ==========================================
    // BACKUP / RESTORE / RESET
    // ==========================================
    if (resource === 'backup-data' && method === 'GET') {
      const [tickets, machines, inspections, bomItems, spareParts, stockTransactions, pmPlans, pdmReadings] =
        await Promise.all([
          getCollection('tickets', () => initialTickets).then((r) => r.data),
          getCollection('machines', () => initialMachines).then((r) => r.data),
          getCollection('inspections', () => initialInspectionSheets).then((r) => r.data),
          getCollection('bomItems', () => initialBOMItems).then((r) => r.data),
          getCollection('spareParts', () => initialSpareParts).then((r) => r.data),
          getCollection('stockTransactions', () => initialStockTransactions).then((r) => r.data),
          getCollection('pmPlans', () => initialAnnualPMPlans).then((r) => r.data),
          getCollection('pdmReadings', () => initialPdmReadings).then((r) => r.data)
        ]);
      return sendJson(res, 200, {
        success: true,
        exportedAt: new Date().toISOString(),
        factory: 'KOCH Packaging (บางแสน BS)',
        tickets,
        machines,
        inspections,
        bomItems,
        spareParts,
        stockTransactions,
        pmPlans,
        pdmReadings
      });
    }

    // Per-collection chunked restore (stays safely under Vercel 4.5MB body limit even for large photo backups!)
    if (resource === 'restore-collection' && method === 'POST') {
      const body = await parseJsonBody(req);
      const collection = body?.collection as CollectionKey;
      const mode = body?.mode === 'append' ? 'append' : 'replace';
      const incoming = body?.data;

      if (!VALID_COLLECTIONS.has(collection) || !Array.isArray(incoming)) {
        return sendJson(res, 400, { success: false, message: 'Invalid collection restore payload' });
      }

      let toSave: any[] = incoming;
      if (mode === 'append') {
        const { data: existing } = await getCollection<any[]>(collection, () => []);
        const byId = new Map<string, any>();
        for (const item of existing) {
          if (item?.id) byId.set(item.id, item);
        }
        for (const item of incoming) {
          if (item?.id) byId.set(item.id, item);
        }
        toSave = Array.from(byId.values());
      }

      if (collection === 'pmPlans') {
        toSave = sanitizePMPlans(toSave);
      } else if (collection === 'inspections') {
        const { data: pmPlans } = await getCollection<MachineAnnualPMPlan[]>('pmPlans', () => initialAnnualPMPlans);
        toSave = sanitizeInspectionSheets(toSave, undefined, pmPlans);
      } else if (collection === 'tickets') {
        toSave = sanitizeTickets(toSave, initialTickets);
      } else if (collection === 'spareParts') {
        toSave = sanitizeSpareParts(toSave, initialSpareParts);
      } else if (collection === 'stockTransactions') {
        toSave = sanitizeStockTransactions(toSave, initialStockTransactions);
      } else if (collection === 'bomItems') {
        toSave = sanitizeBOMItems(toSave, initialBOMItems);
      } else if (collection === 'pdmReadings') {
        toSave = sanitizePdmReadings(toSave, initialPdmReadings);
      }

      await setCollection(collection, toSave);
      return sendJson(res, 200, { success: true, collection, count: toSave.length });
    }

    if (resource === 'restore-data' && method === 'POST') {
      const body = await parseJsonBody(req);
      const writes: Promise<any>[] = [];
      let pmPlansForInsp: MachineAnnualPMPlan[] | undefined;

      if (Array.isArray(body?.pmPlans)) {
        const cleanedPM = sanitizePMPlans(body.pmPlans);
        pmPlansForInsp = cleanedPM.length > 0 ? cleanedPM : JSON.parse(JSON.stringify(initialAnnualPMPlans));
        writes.push(setCollection('pmPlans', pmPlansForInsp));
      }
      if (Array.isArray(body?.tickets)) {
        writes.push(setCollection('tickets', sanitizeTickets(body.tickets, initialTickets)));
      }
      if (Array.isArray(body?.machines) && body.machines.length > 0) {
        writes.push(setCollection('machines', body.machines));
      }
      if (Array.isArray(body?.inspections)) {
        const cleanedInsp = sanitizeInspectionSheets(body.inspections, undefined, pmPlansForInsp);
        writes.push(
          setCollection('inspections', cleanedInsp.length > 0 ? cleanedInsp : generateInitialCheckSheets())
        );
      }
      if (Array.isArray(body?.bomItems)) {
        writes.push(setCollection('bomItems', sanitizeBOMItems(body.bomItems, initialBOMItems)));
      }
      if (Array.isArray(body?.spareParts)) {
        writes.push(setCollection('spareParts', sanitizeSpareParts(body.spareParts, initialSpareParts)));
      }
      if (Array.isArray(body?.stockTransactions)) {
        writes.push(
          setCollection('stockTransactions', sanitizeStockTransactions(body.stockTransactions, initialStockTransactions))
        );
      }
      if (Array.isArray(body?.pdmReadings)) {
        writes.push(setCollection('pdmReadings', sanitizePdmReadings(body.pdmReadings, initialPdmReadings)));
      }

      await Promise.all(writes);
      return sendJson(res, 200, { success: true, message: 'กู้คืนข้อมูลไปยัง Redis สำเร็จเรียบร้อย' });
    }

    if (resource === 'reset-data' && method === 'POST') {
      const freshInspections = generateInitialCheckSheets();
      await Promise.all([
        setCollection('tickets', JSON.parse(JSON.stringify(initialTickets))),
        setCollection('machines', JSON.parse(JSON.stringify(initialMachines))),
        setCollection('inspections', freshInspections),
        setCollection('bomItems', JSON.parse(JSON.stringify(initialBOMItems))),
        setCollection('spareParts', JSON.parse(JSON.stringify(initialSpareParts))),
        setCollection('stockTransactions', JSON.parse(JSON.stringify(initialStockTransactions))),
        setCollection('pmPlans', JSON.parse(JSON.stringify(initialAnnualPMPlans))),
        setCollection('pdmReadings', JSON.parse(JSON.stringify(initialPdmReadings)))
      ]);
      return sendJson(res, 200, { success: true });
    }

    return sendJson(res, 404, { success: false, message: `Route not found: ${method} /api/${segments.join('/')}` });
  } catch (err: any) {
    console.error('[KOCH Vercel API] Error:', err);
    return sendJson(res, 500, { success: false, message: 'Internal server error' });
  }
}
