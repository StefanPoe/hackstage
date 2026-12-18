import { useState, type FormEvent } from "react";
import { AlertTriangle, CheckCircle2, Lock, Plus, Wifi } from "lucide-react";
import type {
  BrandProgress,
  CameraRole,
  QuotaStatus,
  TestStreamResponse,
} from "../types/contracts";
import { testCameraStream, type CreateCameraInput } from "../hooks/useLiveCameras";
import { Button, cx, Field, inputCls, Modal } from "./ui";

function formatPreviewDataUrl(b64: string | null): string | null {
  if (!b64) return null;
  return b64.startsWith("data:") ? b64 : `data:image/jpeg;base64,${b64}`;
}

export function PilotQuotaMeter({
  quota,
  className,
}: {
  quota: QuotaStatus | null;
  className?: string;
}) {
  if (!quota) return null;
  if (quota.max_cameras === null) {
    return (
      <div
        className={cx(
          "inline-flex items-center gap-2 rounded-md border border-line bg-surface px-2.5 py-1 text-[12px] text-ink",
          className,
        )}
        title="Active camera streams (unlimited slots on this instance)"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-success" />
        <span className="font-mono font-medium tabular-nums">
          {quota.used} Active · Unlimited
        </span>
      </div>
    );
  }
  const full = !quota.can_add || quota.used >= quota.max_cameras;
  const pct = Math.min(100, Math.round((quota.used / Math.max(1, quota.max_cameras)) * 100));

  return (
    <div
      className={cx(
        "inline-flex items-center gap-2.5 rounded-md border px-2.5 py-1 text-[12px]",
        full
          ? "border-warning/40 bg-warning/10 text-warning"
          : "border-line bg-surface text-ink",
        className,
      )}
      title={
        full
          ? "Pilot camera slot limit reached. Disable a camera or upgrade your plan."
          : "Active Pilot camera slots"
      }
    >
      {full && <Lock className="h-3.5 w-3.5 shrink-0" />}
      <span className="font-mono font-medium tabular-nums">
        {quota.used} / {quota.max_cameras} Pilot Camera Slots
      </span>
      <span className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-ink/[0.1] sm:inline-block">
        <span
          className={cx(
            "block h-full rounded-full transition-[width]",
            full ? "bg-warning" : "bg-success",
          )}
          style={{ width: `${pct}%` }}
        />
      </span>
    </div>
  );
}

export function QuotaBanner({
  message,
  onDismiss,
}: {
  message: string | null;
  onDismiss?: () => void;
}) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/35 bg-warning/10 px-4 py-3 text-[13px] text-warning"
    >
      <div className="flex items-center gap-2">
        <Lock className="h-4 w-4 shrink-0" />
        <span>{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="text-[12px] font-medium underline underline-offset-2 hover:opacity-80"
        >
          Dismiss
        </button>
      )}
    </div>
  );
}

export function AddCameraModal({
  open,
  onClose,
  brands,
  isQuotaFull,
  quota,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  brands: BrandProgress[];
  isQuotaFull: boolean;
  quota: QuotaStatus | null;
  onCreate: (input: CreateCameraInput) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [url, setUrl] = useState("");
  const [role, setRole] = useState<CameraRole>("stand");
  const [brandId, setBrandId] = useState("");
  const [active, setActive] = useState(!isQuotaFull);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestStreamResponse | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resetForm = () => {
    setName("");
    setDescription("");
    setUrl("");
    setRole("stand");
    setBrandId("");
    setActive(!isQuotaFull);
    setTesting(false);
    setTestResult(null);
    setSubmitting(false);
    setError(null);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    setError(null);
    try {
      const result = await testCameraStream(url);
      setTestResult(result);
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (active && isQuotaFull) {
      setError(
        `Pilot camera limit reached (${quota?.used ?? 5} / ${quota?.max_cameras ?? 5} slots). Turn off a camera, add as idle, or upgrade your Pilot plan.`,
      );
      return;
    }
    setSubmitting(true);
    setError(null);
    const res = await onCreate({
      name,
      description,
      url,
      role,
      brand_id: brandId || null,
      active,
    });
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error || "Could not add camera.");
      return;
    }
    handleClose();
  };

  const previewSrc = formatPreviewDataUrl(testResult?.preview_jpeg_b64 ?? null);

  return (
    <Modal
      title="Add New Camera"
      open={open}
      onClose={handleClose}
      footer={
        <>
          <Button onClick={handleClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            disabled={submitting || (active && isQuotaFull)}
            onClick={() => {
              const form = document.getElementById("add-camera-form") as HTMLFormElement | null;
              form?.requestSubmit();
            }}
          >
            <Plus className="h-4 w-4" />
            {submitting ? "Adding..." : "Add Camera"}
          </Button>
        </>
      }
    >
      <form
        id="add-camera-form"
        onSubmit={(e) => void handleSubmit(e)}
        className="flex flex-col gap-4"
      >
        {isQuotaFull && (
          <div className="flex items-start gap-2 rounded-md border border-warning/35 bg-warning/10 px-3 py-2.5 text-[12.5px] text-warning">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              All {quota?.max_cameras ?? 5} Pilot Camera Slots are active ({quota?.used ?? 5} /{" "}
              {quota?.max_cameras ?? 5}). Turn off an active camera or upgrade your Pilot plan to
              stream more simultaneously.
            </span>
          </div>
        )}

        <Field label="Camera name">
          {(id) => (
            <input
              id={id}
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Promenada Stand 01 · Red Bull"
              className={inputCls}
            />
          )}
        </Field>

        <Field
          label="Stream URL"
          hint="Supports RTSP (rtsp://...), HLS (.m3u8), or YouTube Live URLs."
        >
          {(id) => (
            <div className="flex gap-2">
              <input
                id={id}
                type="text"
                required
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  setTestResult(null);
                }}
                placeholder="rtsp://camera-host/live or https://.../stream.m3u8"
                className={cx(inputCls, "flex-1")}
              />
              <Button
                size="md"
                onClick={() => void handleTest()}
                disabled={testing || !url.trim()}
              >
                <Wifi className="h-4 w-4" />
                {testing ? "Testing..." : "Test Connection"}
              </Button>
            </div>
          )}
        </Field>

        {testResult && (
          <div
            className={cx(
              "rounded-lg border p-3 text-[12.5px]",
              testResult.ok
                ? "border-success/35 bg-success/10 text-success"
                : "border-danger/35 bg-danger/10 text-danger",
            )}
          >
            <div className="flex items-center gap-2 font-medium">
              {testResult.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0" />
              )}
              <span>
                {testResult.ok
                  ? `Connected · ${testResult.width}×${testResult.height} @ ${testResult.fps.toFixed(1)} FPS`
                  : testResult.error || "Stream unreachable."}
              </span>
            </div>
            {previewSrc && (
              <img
                src={previewSrc}
                alt="Stream connection test snapshot"
                className="mt-2.5 aspect-video w-full rounded-md border border-line object-cover"
              />
            )}
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-medium">Camera role</span>
          <div className="grid grid-cols-2 gap-2.5">
            {(
              [
                {
                  id: "stand",
                  title: "Stand",
                  desc: "People + dwell perimeter",
                },
                {
                  id: "stage",
                  title: "Stage",
                  desc: "Logo + OCR screentime",
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRole(opt.id)}
                className={cx(
                  "flex flex-col gap-0.5 rounded-lg border px-3 py-2.5 text-left transition-colors",
                  role === opt.id
                    ? "border-accent bg-accent-soft/60 text-ink ring-1 ring-accent"
                    : "border-line bg-surface hover:border-ink/25",
                )}
              >
                <span className="text-[13.5px] font-semibold">{opt.title}</span>
                <span className="text-[12px] text-muted">{opt.desc}</span>
              </button>
            ))}
          </div>
        </div>

        {brands.length > 0 && (
          <Field label="Assign to partner brand (optional)">
            {(id) => (
              <select
                id={id}
                value={brandId}
                onChange={(e) => setBrandId(e.target.value)}
                className={inputCls}
              >
                <option value="">Unassigned / multi-brand</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}

        <Field label="Location / note (optional)">
          {(id) => (
            <input
              id={id}
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Promenada North corner, facing entrance"
              className={inputCls}
            />
          )}
        </Field>

        <label className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface-2 px-3 py-2.5 text-[13px]">
          <span>
            <span className="font-medium">Start live analysis immediately</span>
            <span className="block text-[12px] text-muted">
              Uses 1 Pilot Camera Slot while active.
            </span>
          </span>
          <input
            type="checkbox"
            checked={active}
            disabled={isQuotaFull && !active}
            onChange={(e) => setActive(e.target.checked)}
            className="h-4 w-4 accent-accent"
          />
        </label>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-danger/30 bg-danger/10 px-3 py-2.5 text-[12.5px] text-danger"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </form>
    </Modal>
  );
}
