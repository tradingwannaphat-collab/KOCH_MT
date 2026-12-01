import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Camera,
  X,
  SwitchCamera,
  Scan,
  CheckCircle2,
  AlertCircle,
  Upload,
  Aperture
} from 'lucide-react';
import { MachineAsset } from '../types/ticket';
import {
  decodeQrFromVideoFrame,
  captureCompressedFrameFromVideo,
  matchMachineFromQrText,
  QrMatchResult
} from '../utils/qrScanner';

interface CameraQrScannerModalProps {
  mode: 'qr_tag' | 'photo_only';
  machines?: MachineAsset[];
  onClose: () => void;
  onQrDetected?: (result: QrMatchResult, capturedPhotoDataUrl: string | null) => void;
  onPhotoCaptured?: (photoDataUrl: string) => void;
  onFallbackFilePick?: () => void;
}

export const CameraQrScannerModal: React.FC<CameraQrScannerModalProps> = ({
  mode,
  machines = [],
  onClose,
  onQrDetected,
  onPhotoCaptured,
  onFallbackFilePick
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const scanCanvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const hasDetectedRef = useRef(false);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [autoAttachPhoto, setAutoAttachPhoto] = useState(true);
  const [detectedFlash, setDetectedFlash] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    hasDetectedRef.current = false;
    setCameraReady(false);
    setCameraError(null);

    const startCamera = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError('เบราว์เซอร์นี้ไม่รองรับการเปิดกล้องสดโดยตรง (หรือไม่ได้เปิดผ่าน HTTPS) กรุณาใช้ปุ่มถ่ายรูป/เลือกรูปด้านล่างแทน');
        return;
      }

      try {
        // Request rear camera first, falling back to any camera if device only has front/webcam
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: facingMode },
              width: { ideal: 1280 },
              height: { ideal: 720 }
            },
            audio: false
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false
          });
        }

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setCameraReady(true);
        }
      } catch (err: any) {
        if (cancelled) return;
        const msg =
          err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
            ? 'ยังไม่ได้อนุญาตสิทธิ์เข้าถึงกล้อง กรุณากด "อนุญาต (Allow)" ที่เบราว์เซอร์ หรือใช้ปุ่มเลือกรูปแทน'
            : err?.name === 'NotFoundError'
            ? 'ไม่พบกล้องในอุปกรณ์นี้ กรุณาใช้ปุ่มเลือกรูปจากเครื่องแทน'
            : 'ไม่สามารถเปิดกล้องสดได้ในขณะนี้ กรุณาใช้ปุ่มถ่ายรูป/เลือกรูปจากเครื่องแทน';
        setCameraError(msg);
      }
    };

    startCamera();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [facingMode, stopCamera]);

  // Real-time QR scanning loop (~6 frames/sec to stay silky smooth & battery friendly)
  useEffect(() => {
    if (mode !== 'qr_tag' || !cameraReady) return;

    let lastScanTs = 0;

    const tick = (ts: number) => {
      if (hasDetectedRef.current) return;
      if (ts - lastScanTs >= 160 && videoRef.current && scanCanvasRef.current) {
        lastScanTs = ts;
        const raw = decodeQrFromVideoFrame(videoRef.current, scanCanvasRef.current);
        if (raw) {
          hasDetectedRef.current = true;
          const match = matchMachineFromQrText(raw, machines);
          const photoUrl = autoAttachPhoto
            ? captureCompressedFrameFromVideo(videoRef.current, 1024, 0.78)
            : null;

          const label = match.matchedMachine
            ? `${match.matchedMachine.tagCode || ''} ${match.matchedMachine.name} (${match.matchedMachine.code})`.trim()
            : match.extractedCode;

          setDetectedFlash(`สแกนพบ: ${label}`);
          stopCamera();

          setTimeout(() => {
            onQrDetected?.(match, photoUrl);
            onClose();
          }, 420);
          return;
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [mode, cameraReady, machines, autoAttachPhoto, onQrDetected, onClose, stopCamera]);

  const handleManualShutter = () => {
    if (!videoRef.current) return;
    const photoUrl = captureCompressedFrameFromVideo(videoRef.current, 1024, 0.78);
    if (!photoUrl) return;

    // Even on manual shutter in qr_tag mode, try decoding one final time
    if (mode === 'qr_tag' && scanCanvasRef.current) {
      const raw = decodeQrFromVideoFrame(videoRef.current, scanCanvasRef.current);
      if (raw) {
        const match = matchMachineFromQrText(raw, machines);
        stopCamera();
        onQrDetected?.(match, photoUrl);
        onClose();
        return;
      }
    }

    stopCamera();
    onPhotoCaptured?.(photoUrl);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="bg-slate-900 text-white w-full max-w-lg rounded-3xl border border-slate-700 shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-4 py-3.5 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="p-2 rounded-xl bg-blue-600/20 text-blue-400 shrink-0">
              {mode === 'qr_tag' ? <Scan className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold truncate">
                {mode === 'qr_tag' ? 'สแกน QR ป้ายเครื่องจักรจากกล้องสด' : 'เปิดกล้องถ่ายภาพหน้างาน'}
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                {mode === 'qr_tag'
                  ? 'ส่องไปที่ QR Code บนป้ายเครื่องจักร KOCH ระบบจะเลือกเครื่องให้อัตโนมัติ'
                  : 'เล็งจุดที่เกิดปัญหาแล้วกดปุ่มถ่ายภาพเพื่อแนบลงใบแจ้งซ่อมทันที'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {cameraReady && (
              <button
                type="button"
                onClick={() => setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'))}
                className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 transition cursor-pointer"
                title="สลับกล้องหน้า / กล้องหลัง"
              >
                <SwitchCamera className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              className="p-2 rounded-xl bg-slate-800 hover:bg-rose-600 text-slate-200 transition cursor-pointer"
              title="ปิดกล้อง"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Camera Viewport */}
        <div className="relative bg-black aspect-[4/3] w-full flex items-center justify-center overflow-hidden">
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className={`w-full h-full object-cover ${cameraReady ? 'opacity-100' : 'opacity-0'}`}
          />
          <canvas ref={scanCanvasRef} className="hidden" />

          {/* Scanning Guide Frame */}
          {cameraReady && mode === 'qr_tag' && !detectedFlash && (
            <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center">
              <div className="w-52 h-52 sm:w-60 sm:h-60 relative rounded-2xl border-2 border-emerald-400/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.42)]">
                <div className="absolute -top-1 -left-1 w-6 h-6 border-t-4 border-l-4 border-emerald-400 rounded-tl-xl" />
                <div className="absolute -top-1 -right-1 w-6 h-6 border-t-4 border-r-4 border-emerald-400 rounded-tr-xl" />
                <div className="absolute -bottom-1 -left-1 w-6 h-6 border-b-4 border-l-4 border-emerald-400 rounded-bl-xl" />
                <div className="absolute -bottom-1 -right-1 w-6 h-6 border-b-4 border-r-4 border-emerald-400 rounded-br-xl" />
                <div className="absolute inset-x-3 top-1/2 h-0.5 bg-emerald-400/80 animate-pulse" />
              </div>
              <div className="mt-4 px-3 py-1 rounded-full bg-black/70 text-[11px] font-medium text-emerald-300 border border-emerald-500/30">
                วาง QR Code ป้ายเครื่องให้อยู่ในกรอบสีเขียว
              </div>
            </div>
          )}

          {/* Success Flash Overlay */}
          {detectedFlash && (
            <div className="absolute inset-0 bg-emerald-950/85 flex flex-col items-center justify-center gap-2 p-6 text-center">
              <CheckCircle2 className="w-12 h-12 text-emerald-400" />
              <div className="text-base font-extrabold text-white">{detectedFlash}</div>
              <div className="text-xs text-emerald-200">กำลังกรอกข้อมูลเครื่องจักรเข้าใบแจ้งซ่อม...</div>
            </div>
          )}

          {/* Loading State */}
          {!cameraReady && !cameraError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 text-slate-300 p-6 text-center">
              <div className="w-8 h-8 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
              <div className="text-xs font-semibold">กำลังเปิดกล้องอุปกรณ์...</div>
              <div className="text-[11px] text-slate-400">หากเบราว์เซอร์ถามสิทธิ์เข้าถึงกล้อง กรุณากด &quot;อนุญาต&quot;</div>
            </div>
          )}

          {/* Error Fallback State */}
          {cameraError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center bg-slate-900">
              <AlertCircle className="w-10 h-10 text-amber-400" />
              <div className="text-xs sm:text-sm font-semibold text-white max-w-sm leading-relaxed">
                {cameraError}
              </div>
              {onFallbackFilePick && (
                <button
                  type="button"
                  onClick={() => {
                    stopCamera();
                    onClose();
                    onFallbackFilePick();
                  }}
                  className="mt-1 flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl transition cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>เลือกรูป / ถ่ายรูปผ่านระบบเครื่องแทน</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Bottom Controls */}
        <div className="p-4 bg-slate-950 border-t border-slate-800 space-y-3">
          {mode === 'qr_tag' && (
            <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
              <span>บันทึกรูปป้ายที่สแกนแนบเข้าใบแจ้งซ่อมด้วยอัตโนมัติ</span>
              <input
                type="checkbox"
                checked={autoAttachPhoto}
                onChange={(e) => setAutoAttachPhoto(e.target.checked)}
                className="w-4 h-4 accent-emerald-500 rounded cursor-pointer"
              />
            </label>
          )}

          <div className="flex items-center gap-2">
            {cameraReady && (
              <button
                type="button"
                onClick={handleManualShutter}
                className="flex-1 flex items-center justify-center gap-2 py-2.5 px-4 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl transition cursor-pointer"
              >
                <Aperture className="w-4 h-4" />
                <span>
                  {mode === 'qr_tag' ? 'ถ่ายภาพป้ายแนบทันที' : 'ถ่ายภาพและแนบลงใบแจ้งซ่อม'}
                </span>
              </button>
            )}

            {onFallbackFilePick && (
              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  onClose();
                  onFallbackFilePick();
                }}
                className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-xl border border-slate-700 transition cursor-pointer whitespace-nowrap"
              >
                เลือกรูปจากไฟล์
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
