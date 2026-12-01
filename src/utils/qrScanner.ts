import jsQR from 'jsqr';
import { MachineAsset } from '../types/ticket';

export interface QrMatchResult {
  rawText: string;
  extractedCode: string;
  matchedMachine: MachineAsset | null;
}

/**
 * Extract machine code / tag from a QR code payload.
 * Supports:
 *  - URLs like https://kochmt.vercel.app/?machine=MA2312012
 *  - Query strings like ?machine=BS-15
 *  - Direct codes like MA2312012, BS-15, FCU260101
 */
export function extractMachineCodeFromQr(rawText: string): string {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return '';

  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      const url = new URL(trimmed);
      const machineParam =
        url.searchParams.get('machine') ||
        url.searchParams.get('code') ||
        url.searchParams.get('tag');
      if (machineParam) return machineParam.trim();
    }
  } catch {
    // Not a standard URL; fall through to regex parsing
  }

  const queryMatch = trimmed.match(/[?&](?:machine|code|tag)=([^&\s]+)/i);
  if (queryMatch?.[1]) {
    try {
      return decodeURIComponent(queryMatch[1]).trim();
    } catch {
      return queryMatch[1].trim();
    }
  }

  return trimmed;
}

/**
 * Match a scanned QR string against the factory machine registry.
 */
export function matchMachineFromQrText(rawText: string, machines: MachineAsset[]): QrMatchResult {
  const extractedCode = extractMachineCodeFromQr(rawText);
  const needle = extractedCode.toLowerCase();
  const fullLower = (rawText || '').toLowerCase();

  // 1. Exact code or tagCode match
  let matched =
    machines.find(
      (m) =>
        m.code.toLowerCase() === needle ||
        (m.tagCode && m.tagCode.toLowerCase() === needle)
    ) || null;

  // 2. Substring match on code, tagCode, or name
  if (!matched && needle.length >= 2) {
    matched =
      machines.find(
        (m) =>
          needle.includes(m.code.toLowerCase()) ||
          fullLower.includes(m.code.toLowerCase()) ||
          (m.tagCode && (needle.includes(m.tagCode.toLowerCase()) || fullLower.includes(m.tagCode.toLowerCase()))) ||
          m.name.toLowerCase() === needle
      ) || null;
  }

  return {
    rawText,
    extractedCode,
    matchedMachine: matched
  };
}

/**
 * Decode a QR code from a live HTMLVideoElement frame onto a reusable canvas.
 */
export function decodeQrFromVideoFrame(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement
): string | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;

  // Scale down very large camera streams for smooth real-time FPS while preserving QR detail
  const maxDim = 960;
  const scale = Math.min(1, maxDim / Math.max(vw, vh));
  const w = Math.round(vw * scale);
  const h = Math.round(vh * scale);

  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(video, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h);
  const decoded = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
  if (decoded?.data) return decoded.data;

  // Also test center focus box (where user aims the printed tag)
  const cropW = Math.round(w * 0.65);
  const cropH = Math.round(h * 0.65);
  const cropX = Math.round((w - cropW) / 2);
  const cropY = Math.round((h - cropH) / 2);
  if (cropW > 120 && cropH > 120) {
    const cropData = ctx.getImageData(cropX, cropY, cropW, cropH);
    const cropDecoded = jsQR(cropData.data, cropW, cropH, { inversionAttempts: 'attemptBoth' });
    if (cropDecoded?.data) return cropDecoded.data;
  }

  return null;
}

/**
 * Capture a clean compressed JPEG data URL from a live HTMLVideoElement.
 */
export function captureCompressedFrameFromVideo(
  video: HTMLVideoElement,
  maxWidth = 1024,
  quality = 0.78
): string | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;

  const scale = Math.min(1, maxWidth / Math.max(vw, vh));
  const w = Math.round(vw * scale);
  const h = Math.round(vh * scale);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(video, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * Helper to scan a specific rectangular region of an Image/Canvas with jsQR.
 */
function scanRegionWithJsQr(
  source: HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  maxTargetDim: number
): string | null {
  if (sw < 40 || sh < 40) return null;
  const scale = Math.min(1, maxTargetDim / Math.max(sw, sh));
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dw, dh);
  const imgData = ctx.getImageData(0, 0, dw, dh);
  const res = jsQR(imgData.data, dw, dh, { inversionAttempts: 'attemptBoth' });
  return res?.data || null;
}

/**
 * Decode a QR code from a File or Blob (e.g. photo taken by mobile camera or uploaded from gallery).
 * Performs native BarcodeDetector (if available) + multi-scale & overlapping quadrant scans with jsQR
 * so even small QR codes printed in the corner of a full A4 label sheet decode reliably.
 */
export async function decodeQrFromImageFile(file: File | Blob): Promise<string | null> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = objectUrl;
    });

    // 1. Try browser native BarcodeDetector if available (very fast & resilient to blur/tilt)
    if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      try {
        const DetectorCtor = (window as any).BarcodeDetector;
        const detector = new DetectorCtor({ formats: ['qr_code'] });
        const barcodes = await detector.detect(img);
        if (Array.isArray(barcodes) && barcodes.length > 0 && barcodes[0]?.rawValue) {
          return String(barcodes[0].rawValue);
        }
      } catch {
        // Fallback cleanly to jsQR
      }
    }

    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return null;

    // 2. Full image scan at medium and high resolution
    const fullMed = scanRegionWithJsQr(img, 0, 0, w, h, 1000);
    if (fullMed) return fullMed;

    const fullHigh = scanRegionWithJsQr(img, 0, 0, w, h, 1800);
    if (fullHigh) return fullHigh;

    // 3. Overlapping 2x2 quadrants + center crop (catches small corner QR codes on printed KOCH tags)
    const halfW = Math.round(w * 0.6);
    const halfH = Math.round(h * 0.6);
    const regions: Array<[number, number, number, number]> = [
      [Math.round(w * 0.2), Math.round(h * 0.2), halfW, halfH], // center
      [0, h - halfH, halfW, halfH], // bottom-left
      [w - halfW, h - halfH, halfW, halfH], // bottom-right
      [0, 0, halfW, halfH], // top-left
      [w - halfW, 0, halfW, halfH] // top-right
    ];

    for (const [sx, sy, sw, sh] of regions) {
      const hit = scanRegionWithJsQr(img, sx, sy, sw, sh, 1100);
      if (hit) return hit;
    }

    // 4. Fine 3x3 overlapping tiles for small QR codes captured from a distance
    const tileW = Math.round(w * 0.44);
    const tileH = Math.round(h * 0.44);
    const steps = [0, 0.28, 0.56];
    for (const ry of steps) {
      for (const rx of steps) {
        const sx = Math.min(w - tileW, Math.round(w * rx));
        const sy = Math.min(h - tileH, Math.round(h * ry));
        const hit = scanRegionWithJsQr(img, sx, sy, tileW, tileH, 900);
        if (hit) return hit;
      }
    }

    return null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
