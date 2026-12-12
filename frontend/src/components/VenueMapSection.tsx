import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Plus, Save, Settings2, Trash2, Video } from "lucide-react";
import {
  FESTIVAL_ZONES,
  FestivalMap3D,
  type FestivalCamera,
  type FestivalCameraStatus,
} from "./FestivalMap3D";
import type { MediaSource } from "../types/contracts";

interface VenueCamera extends FestivalCamera {
  source_id?: string | null;
  brand_id?: string | null;
}

interface PartnerBrand {
  id: string;
  name: string;
}

function findNearestZone(pos: { x: number; y: number; z: number }) {
  let best = FESTIVAL_ZONES[0];
  let bestDist = Number.POSITIVE_INFINITY;
  for (const zone of FESTIVAL_ZONES) {
    const dx = zone.position.x - pos.x;
    const dz = zone.position.z - pos.z;
    const dist = dx * dx + dz * dz;
    if (dist < bestDist) {
      bestDist = dist;
      best = zone;
    }
  }
  return best;
}

function resolveLookAtForStands(stands: string[]): { x: number; y: number; z: number } | undefined {
  for (const label of stands) {
    const zone = FESTIVAL_ZONES.find(
      (z) => label === z.label || label.startsWith(`${z.label} `) || label.startsWith(`${z.label}(`),
    );
    if (zone) {
      return {
        x: zone.position.x,
        y: zone.position.y + 1,
        z: zone.position.z,
      };
    }
  }
  return undefined;
}

export function VenueMapSection() {
  const navigate = useNavigate();
  const [cameras, setCameras] = useState<VenueCamera[]>([]);
  const [cvSources, setCvSources] = useState<MediaSource[]>([]);
  const [brands, setBrands] = useState<PartnerBrand[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unlinkedNotice, setUnlinkedNotice] = useState<string | null>(null);

  // Selected camera draft fields
  const [nameDraft, setNameDraft] = useState("");
  const [customTagInput, setCustomTagInput] = useState("");

  const selectedCamera = useMemo(
    () => cameras.find((c) => c.id === selectedId) ?? null,
    [cameras, selectedId],
  );

  useEffect(() => {
    setNameDraft(selectedCamera?.name ?? "");
    setCustomTagInput("");
  }, [selectedCamera?.id, selectedCamera?.name]);

  const loadData = useCallback(async () => {
    try {
      const [camRes, srcRes] = await Promise.all([
        fetch("/api/venue/cameras"),
        fetch("/api/cv/sources"),
      ]);
      if (!camRes.ok) throw new Error(`Cameras HTTP ${camRes.status}`);
      const camData = (await camRes.json()) as VenueCamera[];
      setCameras(camData);

      if (srcRes.ok) {
        const srcData = (await srcRes.json()) as MediaSource[];
        setCvSources(srcData.filter((s) => s.source_type === "cctv"));
      }

      setSelectedId((prev) => {
        if (prev && camData.some((c) => c.id === prev)) return prev;
        return camData[0]?.id ?? null;
      });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load venue cameras");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    let active = true;
    const loadBrands = async () => {
      try {
        const res = await fetch("/api/status/brands");
        if (!res.ok) return;
        const data = (await res.json()) as Array<{ id: string; name: string }>;
        if (active && Array.isArray(data)) {
          setBrands(data.map((b) => ({ id: b.id, name: b.name })));
        }
      } catch {
        // Non-blocking: brand dropdown remains available with Unassigned option
      }
    };
    void loadBrands();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (editMode) return;
    const timer = window.setInterval(() => {
      void loadData();
    }, 12000);
    return () => window.clearInterval(timer);
  }, [editMode, loadData]);

  const updateCamera = useCallback(
    async (
      cameraId: string,
      patch: Partial<{
        name: string;
        source_id: string | null;
        brand_id: string | null;
        status: FestivalCameraStatus;
        position: { x: number; y: number; z: number };
        lookAt: { x: number; y: number; z: number };
        monitoredStands: string[];
      }>,
    ) => {
      setSaving(true);
      try {
        const res = await fetch(`/api/venue/cameras/${encodeURIComponent(cameraId)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        if (!res.ok) throw new Error(`Update failed (HTTP ${res.status})`);
        const updated = (await res.json()) as VenueCamera;
        setCameras((prev) => prev.map((c) => (c.id === cameraId ? updated : c)));
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to update camera");
      } finally {
        setSaving(false);
      }
    },
    [],
  );

  const handleDoubleClickCamera = useCallback(
    (cameraId: string) => {
      const cam = cameras.find((c) => c.id === cameraId);
      if (!cam) return;

      let resolvedBrandId = cam.brand_id || null;
      if (!resolvedBrandId) {
        const camNameLower = cam.name.toLowerCase();
        const standsLower = cam.monitoredStands.map((s) => s.toLowerCase());
        const matchedBrand = brands.find((b) => {
          const brandNameLower = b.name.trim().toLowerCase();
          if (!brandNameLower) return false;
          if (camNameLower.includes(brandNameLower)) return true;
          return standsLower.some((stand) => stand.includes(brandNameLower));
        });
        if (matchedBrand) {
          resolvedBrandId = matchedBrand.id;
        }
      }

      if (resolvedBrandId) {
        setUnlinkedNotice(null);
        navigate(`/brands/${resolvedBrandId}`);
        return;
      }

      setSelectedId(cam.id);
      setEditMode(true);
      setUnlinkedNotice(
        "No brand linked to this camera yet — pick one under Assigned brand.",
      );
    },
    [brands, cameras, navigate],
  );

  const handleMoveCamera = useCallback(
    (cameraId: string, position: { x: number; y: number; z: number }) => {
      setCameras((prev) => prev.map((c) => (c.id === cameraId ? { ...c, position } : c)));
      void updateCamera(cameraId, { position });
    },
    [updateCamera],
  );

  const handlePlaceCameraAt = useCallback(
    async (position: { x: number; y: number; z: number }) => {
      const nearest = findNearestZone(position);
      const nextNum = String(cameras.length + 1).padStart(2, "0");
      const payload = {
        name: `Cam ${nextNum}`,
        status: "live" as FestivalCameraStatus,
        position,
        lookAt: {
          x: nearest.position.x,
          y: nearest.position.y + 1,
          z: nearest.position.z,
        },
        monitoredStands: [nearest.label],
      };

      setSaving(true);
      try {
        const res = await fetch("/api/venue/cameras", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error(`Create failed (HTTP ${res.status})`);
        const created = (await res.json()) as VenueCamera;
        setCameras((prev) => [...prev, created]);
        setSelectedId(created.id);
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to place camera");
      } finally {
        setSaving(false);
      }
    },
    [cameras.length],
  );

  const handleToggleZone = (zoneLabel: string) => {
    if (!selectedCamera) return;
    const exists = selectedCamera.monitoredStands.includes(zoneLabel);
    const nextStands = exists
      ? selectedCamera.monitoredStands.filter((s) => s !== zoneLabel)
      : [...selectedCamera.monitoredStands, zoneLabel];
    const nextLookAt = resolveLookAtForStands(nextStands);

    setCameras((prev) =>
      prev.map((c) =>
        c.id === selectedCamera.id
          ? {
              ...c,
              monitoredStands: nextStands,
              lookAt: nextLookAt ?? c.lookAt,
            }
          : c,
      ),
    );
    void updateCamera(selectedCamera.id, {
      monitoredStands: nextStands,
      ...(nextLookAt ? { lookAt: nextLookAt } : {}),
    });
  };

  const handleAddCustomTag = () => {
    if (!selectedCamera) return;
    const trimmed = customTagInput.trim();
    if (!trimmed) return;
    if (selectedCamera.monitoredStands.includes(trimmed)) {
      setCustomTagInput("");
      return;
    }
    const nextStands = [...selectedCamera.monitoredStands, trimmed];
    const nextLookAt = resolveLookAtForStands(nextStands);
    setCustomTagInput("");
    setCameras((prev) =>
      prev.map((c) =>
        c.id === selectedCamera.id
          ? { ...c, monitoredStands: nextStands, lookAt: nextLookAt ?? c.lookAt }
          : c,
      ),
    );
    void updateCamera(selectedCamera.id, {
      monitoredStands: nextStands,
      ...(nextLookAt ? { lookAt: nextLookAt } : {}),
    });
  };

  const handleRemoveTag = (tag: string) => {
    if (!selectedCamera) return;
    const nextStands = selectedCamera.monitoredStands.filter((s) => s !== tag);
    const nextLookAt = resolveLookAtForStands(nextStands);
    setCameras((prev) =>
      prev.map((c) =>
        c.id === selectedCamera.id
          ? { ...c, monitoredStands: nextStands, lookAt: nextLookAt ?? c.lookAt }
          : c,
      ),
    );
    void updateCamera(selectedCamera.id, {
      monitoredStands: nextStands,
      ...(nextLookAt ? { lookAt: nextLookAt } : {}),
    });
  };

  const handleSaveSelected = () => {
    if (!selectedCamera) return;
    const trimmedName = nameDraft.trim() || selectedCamera.name;
    void updateCamera(selectedCamera.id, {
      name: trimmedName,
      monitoredStands: selectedCamera.monitoredStands,
      source_id: selectedCamera.source_id ?? null,
      brand_id: selectedCamera.brand_id ?? null,
    });
  };

  const handleDeleteSelected = async () => {
    if (!selectedCamera) return;
    const targetId = selectedCamera.id;
    setSaving(true);
    try {
      const res = await fetch(`/api/venue/cameras/${encodeURIComponent(targetId)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(`Delete failed (HTTP ${res.status})`);
      setCameras((prev) => {
        const remaining = prev.filter((c) => c.id !== targetId);
        setSelectedId(remaining[0]?.id ?? null);
        return remaining;
      });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete camera");
    } finally {
      setSaving(false);
    }
  };

  const liveCount = useMemo(
    () => cameras.filter((c) => c.status === "live").length,
    [cameras],
  );
  const offlineCount = cameras.length - liveCount;
  const zoneLabels = useMemo(() => new Set(FESTIVAL_ZONES.map((z) => z.label)), []);

  return (
    <section className="overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#1E1D1B]">
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2F2D2A] bg-[#242320] px-4 py-3">
        <div className="flex items-center gap-3">
          <Video className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
          <span className="text-xs font-medium text-zinc-100">
            Festival 3D CCTV map
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-4 font-mono text-[11px] text-zinc-300 tabular-nums">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#10B981]" />
              <span>{liveCount} live</span>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[#EF4444]" />
              <span>{offlineCount} offline</span>
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              setEditMode((prev) => !prev);
              setUnlinkedNotice(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-none border px-3 py-1.5 font-mono text-[11px] font-medium transition-colors ${
              editMode
                ? "border-[#726E97] bg-[#726E97] text-white hover:bg-[#807CA6]"
                : "border-[#3F3D38] bg-[#2A2926] text-zinc-100 hover:bg-[#363430]"
            }`}
          >
            <Settings2 className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Camera settings</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="border-b border-[#2F2D2A] bg-rose-500/10 px-4 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* 3D Map */}
      <div className="relative bg-[#171614]">
        <FestivalMap3D
          cameras={cameras}
          selectedCameraId={selectedId}
          editMode={editMode}
          heightClassName="h-[420px]"
          onSelectCamera={setSelectedId}
          onDoubleClickCamera={handleDoubleClickCamera}
          onMoveCamera={handleMoveCamera}
          onPlaceCameraAt={handlePlaceCameraAt}
        />
        {loading && cameras.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#171614]/70 font-mono text-xs text-zinc-400">
            Loading venue cameras...
          </div>
        )}
      </div>

      <div className="border-t border-[#2F2D2A] bg-[#1E1D1B] px-4 py-1.5 text-[11px] text-zinc-500">
        Double-click a camera to open its brand mini-dash.
      </div>

      {/* 2-column settings panel */}
      {editMode && (
        <div className="grid grid-cols-1 divide-y divide-[#2F2D2A] border-t border-[#2F2D2A] bg-[#171614] lg:grid-cols-[320px_1fr] lg:divide-x lg:divide-y-0">
          {/* Left column: Camera roster */}
          <div className="flex flex-col justify-between p-4">
            <div>
              <div className="mb-3 flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-200">
                  Camera roster
                </span>
                <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                  {cameras.length} total
                </span>
              </div>

              <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                {cameras.map((cam) => {
                  const isSelected = cam.id === selectedId;
                  const isCamLive = cam.status === "live";
                  return (
                    <button
                      key={cam.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(cam.id);
                        setUnlinkedNotice(null);
                      }}
                      className={`w-full border px-3 py-2.5 text-left transition-colors ${
                        isSelected
                          ? "border-[#726E97] bg-[#242320]"
                          : "border-[#2F2D2A] bg-[#1E1D1B] hover:border-[#3F3D38]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              isCamLive ? "bg-[#10B981]" : "bg-[#EF4444]"
                            }`}
                          />
                          <span className="truncate text-xs font-medium text-zinc-100">
                            {cam.name}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-zinc-500">
                          {isCamLive ? "Live" : "Offline"}
                        </span>
                      </div>

                      {cam.monitoredStands.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {cam.monitoredStands.map((stand) => (
                            <span
                              key={stand}
                              className="border border-[#2F2D2A] bg-[#151412] px-1.5 py-0.5 font-mono text-[11px] text-zinc-400"
                            >
                              {stand}
                            </span>
                          ))}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setSelectedId(null)}
              className={`mt-4 flex w-full items-center justify-center gap-1.5 rounded-none border px-3 py-2 font-mono text-[11px] font-medium transition-colors ${
                selectedId === null
                  ? "border-[#726E97] bg-[#726E97] text-white"
                  : "border-[#3F3D38] bg-[#2A2926] text-zinc-100 hover:bg-[#363430]"
              }`}
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>
                {selectedId === null ? "Click map to place camera" : "Add camera"}
              </span>
            </button>
          </div>

          {/* Right column: Selected camera settings */}
          <div className="p-4">
            {selectedCamera ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2F2D2A] pb-3">
                  <div>
                    <div className="text-xs font-medium text-zinc-100">
                      Selected camera settings
                    </div>
                    <p className="mt-0.5 text-[11px] text-zinc-400">
                      Click anywhere on the 3D map to reposition this camera
                    </p>
                  </div>
                  <div className="font-mono text-[11px] text-zinc-500 tabular-nums">
                    x: {selectedCamera.position.x.toFixed(1)}, z:{" "}
                    {selectedCamera.position.z.toFixed(1)}
                  </div>
                </div>

                {unlinkedNotice && (
                  <div className="border border-[#726E97]/50 bg-[#726E97]/10 px-3 py-2 text-[11px] text-zinc-200">
                    {unlinkedNotice}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  {/* Name */}
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                      Name
                    </label>
                    <input
                      type="text"
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      onBlur={() => {
                        const trimmed = nameDraft.trim();
                        if (trimmed && trimmed !== selectedCamera.name) {
                          void updateCamera(selectedCamera.id, { name: trimmed });
                        }
                      }}
                      className="w-full rounded-none border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-100 outline-none focus:border-[#726E97]"
                      placeholder="Camera name"
                    />
                  </div>

                  {/* Link to CV source */}
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                      Link to CV source
                    </label>
                    <select
                      value={selectedCamera.source_id ?? ""}
                      onChange={(e) => {
                        const val = e.target.value || null;
                        void updateCamera(selectedCamera.id, { source_id: val });
                      }}
                      className="w-full rounded-none border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-100 outline-none focus:border-[#726E97]"
                    >
                      <option value="">None (unlinked)</option>
                      {cvSources.map((src) => (
                        <option key={src.id} value={src.id}>
                          {src.name} ({src.state})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Assigned brand */}
                  <div>
                    <label className="mb-1.5 block text-[11px] font-medium text-zinc-400">
                      Assigned brand
                    </label>
                    <select
                      value={selectedCamera.brand_id || ""}
                      onChange={(e) => {
                        const val = e.target.value || null;
                        setUnlinkedNotice(null);
                        void updateCamera(selectedCamera.id, { brand_id: val });
                      }}
                      className="w-full rounded-none border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-100 outline-none focus:border-[#726E97]"
                    >
                      <option value="">Unassigned</option>
                      {brands.map((brand) => (
                        <option key={brand.id} value={brand.id}>
                          {brand.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Status toggle */}
                <div>
                  <div className="mb-1.5 text-[11px] font-medium text-zinc-400">
                    Camera status
                  </div>
                  <div className="inline-flex border border-[#2F2D2A] bg-[#151412]">
                    <button
                      type="button"
                      onClick={() =>
                        void updateCamera(selectedCamera.id, { status: "live" })
                      }
                      className={`inline-flex items-center gap-2 rounded-none px-3 py-1.5 font-mono text-[11px] transition-colors ${
                        selectedCamera.status === "live"
                          ? "bg-[#10B981]/20 text-[#10B981]"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      <span className="h-2 w-2 rounded-full bg-[#10B981]" />
                      <span>Live</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void updateCamera(selectedCamera.id, { status: "offline" })
                      }
                      className={`inline-flex items-center gap-2 rounded-none border-l border-[#2F2D2A] px-3 py-1.5 font-mono text-[11px] transition-colors ${
                        selectedCamera.status !== "live"
                          ? "bg-[#EF4444]/20 text-[#EF4444]"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      <span className="h-2 w-2 rounded-full bg-[#EF4444]" />
                      <span>Offline / Unused</span>
                    </button>
                  </div>
                </div>

                {/* Monitored stands / stages */}
                <div>
                  <div className="mb-1.5 text-[11px] font-medium text-zinc-400">
                    Monitored stands / stages
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {FESTIVAL_ZONES.map((zone) => {
                      const active = selectedCamera.monitoredStands.includes(zone.label);
                      return (
                        <button
                          key={zone.id}
                          type="button"
                          onClick={() => handleToggleZone(zone.label)}
                          className={`rounded-none border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                            active
                              ? "border-[#726E97] bg-[#726E97]/25 text-zinc-100"
                              : "border-[#2F2D2A] bg-[#151412] text-zinc-400 hover:border-[#3F3D38] hover:text-zinc-200"
                          }`}
                        >
                          {zone.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Custom tags already added */}
                  {selectedCamera.monitoredStands.some((s) => !zoneLabels.has(s)) && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {selectedCamera.monitoredStands
                        .filter((s) => !zoneLabels.has(s))
                        .map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => handleRemoveTag(tag)}
                            title="Click to remove tag"
                            className="rounded-none border border-[#726E97]/60 bg-[#242320] px-2.5 py-1 font-mono text-[11px] text-zinc-200 hover:border-[#EF4444]/60 hover:text-rose-300"
                          >
                            {tag} ×
                          </button>
                        ))}
                    </div>
                  )}

                  {/* Custom label input */}
                  <div className="mt-2.5 flex gap-2">
                    <input
                      type="text"
                      value={customTagInput}
                      onChange={(e) => setCustomTagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddCustomTag();
                        }
                      }}
                      placeholder="Custom label (e.g. Stand 1 · COCA COLA)"
                      className="flex-1 rounded-none border border-[#2F2D2A] bg-[#151412] px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-[#726E97]"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomTag}
                      className="rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-1.5 font-mono text-[11px] font-medium text-zinc-100 transition-colors hover:bg-[#363430]"
                    >
                      Add tag
                    </button>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#2F2D2A] pt-3">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSaveSelected}
                    className="inline-flex items-center gap-1.5 rounded-none border border-[#726E97] bg-[#726E97] px-3 py-1.5 font-mono text-[11px] font-medium text-white transition-colors hover:bg-[#807CA6] disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>{saving ? "Saving..." : "Save"}</span>
                  </button>

                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleDeleteSelected()}
                    className="inline-flex items-center gap-1.5 rounded-none border border-[#2F2D2A] bg-[#151412] px-3 py-1.5 font-mono text-[11px] font-medium text-rose-400 transition-colors hover:border-[#EF4444]/60 hover:bg-[#EF4444]/10 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex h-full min-h-[220px] flex-col items-center justify-center gap-3 border border-dashed border-[#2F2D2A] bg-[#151412] p-6 text-center">
                <p className="text-xs font-medium text-zinc-200">
                  Placing new camera
                </p>
                <p className="max-w-sm text-[11px] text-zinc-400">
                  Click anywhere on the 3D venue map above to place a new camera at that position, or place one at the center of the venue.
                </p>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handlePlaceCameraAt({ x: 0, y: 0, z: 0 })}
                  className="inline-flex items-center gap-1.5 rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-1.5 font-mono text-[11px] font-medium text-zinc-100 transition-colors hover:bg-[#363430] disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Place at center</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
