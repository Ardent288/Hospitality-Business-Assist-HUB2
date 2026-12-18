import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Crosshair,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  MapPinPlus,
  Plus,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_POI_CATEGORIES,
  type CoordinateSource,
  type GcpVerificationStatus,
  type PoiPhotoAttachment,
  type PointOfInterest,
} from '../services/poiSystemService';
import { extractExifGpsFromFile, mgaSouthToLatLng } from '../utils/exifGpsParser';

export interface PoiEditorDraft {
  editingId: string | null;
  name: string;
  category: string;
  customCategory: string;
  description: string;
  referenceNumber: string;
  projectName: string;
  latStr: string;
  lngStr: string;
  elevationStr: string;
  crs: string;
  coordinateSource: CoordinateSource;
  accuracyStr: string;
  dateRecorded: string;
  equipment: string;
  pano360Url: string;
  streetViewUrl: string;
  notes: string;
  tagsStr: string;
  photos: PoiPhotoAttachment[];
  // GCP survey control fields (18-field full set)
  gcpId: string;
  eastingStr: string;
  northingStr: string;
  gcpElevationStr: string;
  horizontalCrs: string;
  epsgCode: string;
  verticalDatum: string;
  surveyMethod: string;
  gcpEquipment: string;
  horizontalAccuracyStr: string;
  verticalAccuracyStr: string;
  surveyDate: string;
  surveyOperator: string;
  controlDescription: string;
  controlPhotoUrl: string;
  controlPhotoName: string;
  verificationStatus: GcpVerificationStatus;
  verificationDate: string;
  verificationNotes: string;
  displayDerivedFromProjected: boolean;
}

export function createBlankDraft(mode: 'poi' | 'gcp', existingGcpCount = 0): PoiEditorDraft {
  const today = new Date().toISOString().slice(0, 10);
  const nextGcpNum = String(existingGcpCount + 1).padStart(2, '0');
  return {
    editingId: null,
    name: '',
    category: mode === 'gcp' ? 'Ground Control Point' : 'Site Photograph',
    customCategory: '',
    description: '',
    referenceNumber: mode === 'gcp' ? `BSCP-GCP-${nextGcpNum}` : '',
    projectName: 'Bridport Operations 2026',
    latStr: '',
    lngStr: '',
    elevationStr: '',
    crs: '', // Never silently assume WGS84, GDA2020 or MGA zone
    coordinateSource: 'Manual',
    accuracyStr: '',
    dateRecorded: today,
    equipment: '',
    pano360Url: '',
    streetViewUrl: '',
    notes: '',
    tagsStr: '',
    photos: [],
    gcpId: `BSCP-GCP-${nextGcpNum}`,
    eastingStr: '',
    northingStr: '',
    gcpElevationStr: '',
    horizontalCrs: '',
    epsgCode: '',
    verticalDatum: '',
    surveyMethod: '',
    gcpEquipment: '',
    horizontalAccuracyStr: '',
    verticalAccuracyStr: '',
    surveyDate: '',
    surveyOperator: '',
    controlDescription: '',
    controlPhotoUrl: '',
    controlPhotoName: '',
    verificationStatus: 'Proposed', // Never auto-mark manual entries as Verified
    verificationDate: '',
    verificationNotes: '',
    displayDerivedFromProjected: false,
  };
}

export function createDraftFromPoint(item: PointOfInterest, customCategories: string[]): PoiEditorDraft {
  const allKnown = [...DEFAULT_POI_CATEGORIES, ...customCategories];
  const isKnown = allKnown.includes(item.category);
  const sc = item.surveyControl;
  return {
    editingId: item.id,
    name: item.name,
    category: isKnown ? item.category : '__custom__',
    customCategory: isKnown ? '' : item.category,
    description: item.description,
    referenceNumber: item.referenceNumber,
    projectName: item.projectName || item.projectId || '',
    latStr: item.rawLatitude ?? String(item.lat),
    lngStr: item.rawLongitude ?? String(item.lng),
    elevationStr: item.rawElevation ?? (item.elevation !== undefined ? String(item.elevation) : ''),
    crs: item.crs ?? '',
    coordinateSource: item.coordinateSource,
    accuracyStr:
      item.coordinateAccuracy !== undefined ? String(item.coordinateAccuracy) : '',
    dateRecorded: item.dateRecorded || new Date().toISOString().slice(0, 10),
    equipment: item.equipment ?? '',
    pano360Url: item.pano360Url ?? item.webUrl ?? '',
    streetViewUrl: item.streetViewUrl ?? '',
    notes: item.notes ?? '',
    tagsStr: (item.tags ?? []).join(', '),
    photos: item.photos ? [...item.photos] : [],
    gcpId: sc?.gcpId || sc?.gcpRefNumber || item.referenceNumber || '',
    eastingStr: sc?.easting ?? '',
    northingStr: sc?.northing ?? '',
    gcpElevationStr: sc?.elevation ?? (item.rawElevation ?? ''),
    horizontalCrs: sc?.horizontalCrs ?? '',
    epsgCode: sc?.epsgCode ?? '',
    verticalDatum: sc?.verticalDatum ?? '',
    surveyMethod: sc?.surveyMethod ?? '',
    gcpEquipment: sc?.equipment ?? '',
    horizontalAccuracyStr: sc?.horizontalAccuracy ?? '',
    verticalAccuracyStr: sc?.verticalAccuracy ?? '',
    surveyDate: sc?.surveyDate ?? '',
    surveyOperator: sc?.surveyOperator ?? '',
    controlDescription: sc?.controlDescription ?? '',
    controlPhotoUrl: sc?.controlPhotoUrl ?? '',
    controlPhotoName: sc?.controlPhotoName ?? '',
    verificationStatus: sc?.verificationStatus ?? 'Proposed',
    verificationDate: sc?.verificationDate ?? '',
    verificationNotes: sc?.verificationNotes ?? '',
    displayDerivedFromProjected: Boolean(sc?.displayDerivedFromProjected),
  };
}

/** Resize uploaded photos cleanly to keep localStorage lightweight while preserving sharp previews. */
async function readCompressedPhotoDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const rawUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawUrl) {
        resolve('');
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxDim = 960;
        let { width, height } = img;
        if (width <= maxDim && height <= maxDim && rawUrl.length < 220000) {
          resolve(rawUrl);
          return;
        }
        const scale = Math.min(1, maxDim / Math.max(width, height));
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.78));
      };
      img.onerror = () => resolve(rawUrl);
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

interface PoiEditorModalProps {
  mode: 'poi' | 'gcp';
  draft: PoiEditorDraft;
  customCategories: string[];
  activeOperatorName: string;
  onChangeDraft: (next: PoiEditorDraft) => void;
  onRequestMapPick: () => void;
  onClose: () => void;
  onSave: (point: PointOfInterest, newCustomCategory?: string) => void;
}

export const PoiEditorModal: React.FC<PoiEditorModalProps> = ({
  mode,
  draft,
  customCategories,
  activeOperatorName,
  onChangeDraft,
  onRequestMapPick,
  onClose,
  onSave,
}) => {
  const [formNotice, setFormNotice] = useState<{
    tone: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);
  const [locatingGps, setLocatingGps] = useState(false);
  const [mgaZoneHelper, setMgaZoneHelper] = useState<number>(55);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const gcpPhotoInputRef = useRef<HTMLInputElement | null>(null);

  const isGcp = mode === 'gcp' || draft.category === 'Ground Control Point';
  const allCategories = [...DEFAULT_POI_CATEGORIES, ...customCategories];

  // Ensure GCP mode keeps category set to Ground Control Point
  useEffect(() => {
    if (mode === 'gcp' && draft.category !== 'Ground Control Point') {
      onChangeDraft({ ...draft, category: 'Ground Control Point' });
    }
  }, [mode, draft, onChangeDraft]);

  const patch = (partial: Partial<PoiEditorDraft>) => {
    onChangeDraft({ ...draft, ...partial });
  };

  const handleUseCurrentGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setFormNotice({
        tone: 'error',
        text: 'GPS geolocation is not supported by this browser or device.',
      });
      return;
    }
    setLocatingGps(true);
    setFormNotice({ tone: 'info', text: 'Acquiring current device GPS coordinates…' });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocatingGps(false);
        const latStr = pos.coords.latitude.toFixed(7);
        const lngStr = pos.coords.longitude.toFixed(7);
        const altStr =
          pos.coords.altitude !== null && Number.isFinite(pos.coords.altitude)
            ? pos.coords.altitude.toFixed(2)
            : draft.elevationStr;
        const acc = Math.round(pos.coords.accuracy * 10) / 10;

        patch({
          latStr,
          lngStr,
          elevationStr: altStr,
          accuracyStr: String(acc),
          coordinateSource: 'GPS',
          crs: 'WGS84',
          // Never auto-verify from ordinary device GPS
          verificationStatus:
            isGcp && draft.verificationStatus === 'Verified' ? 'Proposed' : draft.verificationStatus,
        });
        setFormNotice({
          tone: 'success',
          text: `Captured device GPS (±${acc}m). Note: Ordinary device GPS is not survey-grade control.`,
        });
      },
      (err) => {
        setLocatingGps(false);
        setFormNotice({
          tone: 'error',
          text: `Could not acquire GPS location: ${err.message}`,
        });
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 5000 }
    );
  };

  const handleComputeDisplayFromMga = () => {
    const e = Number(draft.eastingStr);
    const n = Number(draft.northingStr);
    if (!draft.eastingStr.trim() || !draft.northingStr.trim() || !Number.isFinite(e) || !Number.isFinite(n)) {
      setFormNotice({
        tone: 'error',
        text: 'Enter valid numeric Easting and Northing values first.',
      });
      return;
    }
    const result = mgaSouthToLatLng(e, n, mgaZoneHelper);
    if (!result) {
      setFormNotice({
        tone: 'error',
        text: 'Could not convert Easting/Northing — check values and MGA Zone.',
      });
      return;
    }
    patch({
      latStr: result.lat.toFixed(7),
      lngStr: result.lng.toFixed(7),
      displayDerivedFromProjected: true,
    });
    setFormNotice({
      tone: 'success',
      text: `Computed map display Lat/Lng (${result.lat.toFixed(6)}, ${result.lng.toFixed(6)}) from MGA Zone ${mgaZoneHelper} South. Original surveyed Easting/Northing & CRS remain preserved verbatim.`,
    });
  };

  const handleUploadPoiPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const exif = await extractExifGpsFromFile(file);
    const dataUrl = await readCompressedPhotoDataUrl(file);

    const attachment: PoiPhotoAttachment = {
      id: `photo-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: file.name,
      dataUrl,
      addedAt: new Date().toISOString(),
      exifExtracted: exif.found,
    };

    const nextPatch: Partial<PoiEditorDraft> = {
      photos: [...draft.photos, attachment],
    };

    if (exif.found && exif.lat !== undefined && exif.lng !== undefined) {
      nextPatch.latStr = String(exif.lat);
      nextPatch.lngStr = String(exif.lng);
      if (exif.altitude !== undefined) {
        nextPatch.elevationStr = String(exif.altitude);
      }
      if (exif.dateTimeOriginal) {
        nextPatch.dateRecorded = exif.dateTimeOriginal;
      }
      nextPatch.coordinateSource = 'Photo EXIF';
      if (!draft.crs) {
        nextPatch.crs = 'WGS84';
      }
      setFormNotice({ tone: 'success', text: `${file.name}: ${exif.message}` });
    } else {
      setFormNotice({ tone: 'info', text: `${file.name} attached. ${exif.message}` });
    }

    patch(nextPatch);
  };

  const handleUploadGcpPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const exif = await extractExifGpsFromFile(file);
    const dataUrl = await readCompressedPhotoDataUrl(file);
    const nextPatch: Partial<PoiEditorDraft> = {
      controlPhotoUrl: dataUrl,
      controlPhotoName: file.name,
    };

    // Only populate lat/lng from EXIF if user hasn't already entered survey coordinates
    if (!draft.latStr && !draft.lngStr && exif.found && exif.lat !== undefined && exif.lng !== undefined) {
      nextPatch.latStr = String(exif.lat);
      nextPatch.lngStr = String(exif.lng);
      nextPatch.coordinateSource = 'Photo EXIF';
      setFormNotice({
        tone: 'info',
        text: `Control photo "${file.name}" attached and EXIF coordinates populated (${exif.lat.toFixed(6)}, ${exif.lng.toFixed(6)}). Remember EXIF photo GPS is not survey-grade.`,
      });
    } else {
      setFormNotice({
        tone: 'success',
        text: `Control point photograph "${file.name}" attached.`,
      });
    }
    patch(nextPatch);
  };

  const handleApplyCrsPreset = (horizontalCrs: string, epsgCode: string) => {
    patch({
      horizontalCrs,
      epsgCode,
      crs: horizontalCrs,
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = draft.name.trim();
    if (!cleanName) {
      setFormNotice({ tone: 'error', text: 'Point name / title is required.' });
      return;
    }

    const latRaw = draft.latStr.trim();
    const lngRaw = draft.lngStr.trim();
    const latNum = Number(latRaw);
    const lngNum = Number(lngRaw);

    if (
      !latRaw ||
      !lngRaw ||
      !Number.isFinite(latNum) ||
      !Number.isFinite(lngNum) ||
      latNum < -90 ||
      latNum > 90 ||
      lngNum < -180 ||
      lngNum > 180
    ) {
      setFormNotice({
        tone: 'error',
        text: 'Valid geographic Latitude (-90 to 90) and Longitude (-180 to 180) are required for map placement. Use GPS, Pick on Map, manual entry, or convert from MGA Easting/Northing.',
      });
      return;
    }

    let finalCategory = draft.category;
    let newCustomCategory: string | undefined;
    if (mode === 'gcp') {
      finalCategory = 'Ground Control Point';
    } else if (draft.category === '__custom__') {
      const custom = draft.customCategory.trim();
      if (!custom) {
        setFormNotice({ tone: 'error', text: 'Enter a name for the new custom category.' });
        return;
      }
      finalCategory = custom;
      newCustomCategory = custom;
    }

    const effectiveIsGcp = finalCategory === 'Ground Control Point';
    if (effectiveIsGcp && !draft.gcpId.trim()) {
      setFormNotice({ tone: 'error', text: 'GCP ID is required for Ground Control Points.' });
      return;
    }

    const elevRaw = draft.elevationStr.trim();
    const elevNum = elevRaw !== '' && Number.isFinite(Number(elevRaw)) ? Number(elevRaw) : undefined;
    const accRaw = draft.accuracyStr.trim();
    const accNum = accRaw !== '' && Number.isFinite(Number(accRaw)) ? Number(accRaw) : undefined;
    const nowIso = new Date().toISOString();

    const tags = draft.tagsStr
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    const panoUrl = draft.pano360Url.trim();
    const svUrl = draft.streetViewUrl.trim();
    const projectName = draft.projectName.trim();

    const point: PointOfInterest = {
      id: draft.editingId || `poi-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      category: finalCategory,
      description: draft.description.trim(),
      referenceNumber:
        draft.referenceNumber.trim() ||
        (effectiveIsGcp ? draft.gcpId.trim() : `POI-${Math.floor(100 + Math.random() * 900)}`),
      projectId: projectName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'default',
      projectName,
      lat: latNum,
      lng: lngNum,
      rawLatitude: latRaw,
      rawLongitude: lngRaw,
      elevation: elevNum,
      rawElevation: elevRaw || undefined,
      crs: draft.crs.trim() || (effectiveIsGcp ? draft.horizontalCrs.trim() : ''),
      coordinateSource: draft.coordinateSource,
      coordinateAccuracy: accNum,
      reportedAccuracy: accNum,
      dateRecorded: draft.dateRecorded || nowIso.slice(0, 10),
      photos: draft.photos,
      photoUrl: draft.photos[0]?.dataUrl || (effectiveIsGcp ? draft.controlPhotoUrl : ''),
      webUrl: panoUrl,
      pano360Url: panoUrl,
      streetViewUrl: svUrl,
      notes: draft.notes.trim(),
      equipment: draft.equipment.trim(),
      tags,
      surveyControl: effectiveIsGcp
        ? {
            gcpId: draft.gcpId.trim(),
            gcpRefNumber: draft.gcpId.trim(),
            easting: draft.eastingStr.trim(),
            northing: draft.northingStr.trim(),
            elevation: draft.gcpElevationStr.trim() || elevRaw,
            horizontalCrs: draft.horizontalCrs.trim(),
            epsgCode: draft.epsgCode.trim(),
            verticalDatum: draft.verticalDatum.trim(),
            surveyMethod: draft.surveyMethod.trim(),
            equipment: draft.gcpEquipment.trim(),
            horizontalAccuracy: draft.horizontalAccuracyStr.trim(),
            verticalAccuracy: draft.verticalAccuracyStr.trim(),
            surveyDate: draft.surveyDate.trim(),
            surveyOperator: draft.surveyOperator.trim(),
            controlDescription: draft.controlDescription.trim(),
            controlPhotoUrl: draft.controlPhotoUrl,
            controlPhotoName: draft.controlPhotoName,
            verificationStatus: draft.verificationStatus,
            verificationDate: draft.verificationDate.trim(),
            verificationNotes: draft.verificationNotes.trim(),
            displayDerivedFromProjected: draft.displayDerivedFromProjected,
          }
        : undefined,
      createdAt: nowIso,
      updatedAt: nowIso,
      createdByName: activeOperatorName || 'HBA Operator',
    };

    onSave(point, newCustomCategory);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#1B2340]/45 backdrop-blur-xs">
      <div className="bg-white border border-[#D9DDEC] rounded-lg shadow-xl max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-3.5 bg-[#F8F9FC] border-b border-[#D9DDEC] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {isGcp ? (
              <Target className="w-4 h-4 text-[#B91C1C]" aria-hidden="true" />
            ) : (
              <MapPinPlus className="w-4 h-4 text-[#2F3B69]" aria-hidden="true" />
            )}
            <h2 className="text-sm font-bold text-[#1B2340]">
              {draft.editingId
                ? isGcp
                  ? 'Edit Ground Control Point (Shared POI Record)'
                  : 'Edit Point of Interest'
                : isGcp
                ? 'Add Ground Control Point'
                : 'Add Point of Interest'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close editor"
            className="w-7 h-7 rounded border border-[#D9DDEC] bg-white text-[#5E698E] hover:text-[#1B2340] inline-flex items-center justify-center"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-5 overflow-y-auto space-y-5 flex-1">
          {formNotice && (
            <div
              role="status"
              className={`px-3.5 py-2 rounded border text-xs flex items-center justify-between gap-2 ${
                formNotice.tone === 'error'
                  ? 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                  : formNotice.tone === 'info'
                  ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                  : 'bg-[#ECFDF5] border-[#A7F3D0] text-[#15803D]'
              }`}
            >
              <div className="flex items-center gap-2">
                {formNotice.tone === 'error' ? (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>{formNotice.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setFormNotice(null)}
                className="font-semibold hover:underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Core Identity Section */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="space-y-1 sm:col-span-2">
              <label className="block text-xs font-bold text-[#1B2340]">
                {isGcp ? 'Control Point Name / Label' : 'Point Name'}{' '}
                <span className="text-[#B91C1C]">*</span>
              </label>
              <input
                type="text"
                required
                value={draft.name}
                onChange={(e) => patch({ name: e.target.value })}
                placeholder={
                  isGcp
                    ? 'e.g. GCP 2 - Foreshore Concrete Bollard'
                    : 'e.g. 360 Photo - Foreshore Powered Sites View'
                }
                className="w-full h-9 px-3 text-xs font-semibold text-[#1B2340] bg-[#F8F9FC] border border-[#D9DDEC] rounded focus:outline-none focus:border-[#2F3B69]"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-bold text-[#1B2340]">Category</label>
              {mode === 'gcp' ? (
                <div className="h-9 px-3 rounded bg-[#FEF2F2] border border-[#FECACA] text-[#991B1B] text-xs font-bold flex items-center gap-1.5">
                  <Target className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Ground Control Point</span>
                </div>
              ) : (
                <select
                  value={draft.category}
                  onChange={(e) => patch({ category: e.target.value })}
                  className="w-full h-9 px-2.5 text-xs font-semibold text-[#1B2340] bg-[#F8F9FC] border border-[#D9DDEC] rounded"
                >
                  {allCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                  <option value="__custom__">+ Create Custom Category…</option>
                </select>
              )}
            </div>
          </div>

          {mode !== 'gcp' && draft.category === '__custom__' && (
            <div className="space-y-1">
              <label className="block text-xs font-bold text-[#1B2340]">
                New Custom Category Name <span className="text-[#B91C1C]">*</span>
              </label>
              <input
                type="text"
                required
                value={draft.customCategory}
                onChange={(e) => patch({ customCategory: e.target.value })}
                placeholder="e.g. Coastal Erosion Marker, Utility Pit, Drone Orbit Target"
                className="w-full h-9 px-3 text-xs text-[#1B2340] bg-[#F8F9FC] border border-[#D9DDEC] rounded"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div className="space-y-1">
              <label className="block text-xs font-bold text-[#1B2340]">
                {isGcp ? 'GCP ID' : 'Reference Number / Code'}
                {isGcp && <span className="text-[#B91C1C]"> *</span>}
              </label>
              <input
                type="text"
                required={isGcp}
                value={isGcp ? draft.gcpId : draft.referenceNumber}
                onChange={(e) =>
                  isGcp
                    ? patch({ gcpId: e.target.value, referenceNumber: e.target.value })
                    : patch({ referenceNumber: e.target.value })
                }
                placeholder={isGcp ? 'e.g. BSCP-GCP-02' : 'e.g. PANO-04'}
                className="w-full h-8 px-2.5 text-xs font-mono text-[#1B2340] bg-[#F8F9FC] border border-[#D9DDEC] rounded"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-bold text-[#1B2340]">Project</label>
              <input
                type="text"
                value={draft.projectName}
                onChange={(e) => patch({ projectName: e.target.value })}
                placeholder="e.g. Bridport Orthomosaic 2026"
                className="w-full h-8 px-2.5 text-xs text-[#1B2340] bg-[#F8F9FC] border border-[#D9DDEC] rounded"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-bold text-[#1B2340]">Date Recorded</label>
              <input
                type="date"
                value={draft.dateRecorded}
                onChange={(e) => patch({ dateRecorded: e.target.value })}
                className="w-full h-8 px-2.5 text-xs font-mono text-[#1B2340] bg-[#F8F9FC] border border-[#D9DDEC] rounded"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-bold text-[#1B2340]">Description</label>
            <textarea
              rows={2}
              value={draft.description}
              onChange={(e) => patch({ description: e.target.value })}
              placeholder="Location context, purpose, visibility, or access details…"
              className="w-full p-2.5 text-xs text-[#1B2340] bg-[#F8F9FC] border border-[#D9DDEC] rounded leading-relaxed resize-y"
            />
          </div>

          {/* Location Entry: A. Current GPS, B. Manual Precision, C. Pick on Map */}
          <div className="border-t border-[#D9DDEC] pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold text-[#1B2340]">
                  Geographic Location &amp; Coordinate Entry
                </h3>
                <p className="text-[11px] text-[#5E698E]">
                  Use device GPS, enter exact precision coordinates manually, or click a point on the map.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleUseCurrentGps}
                  disabled={locatingGps}
                  className="h-8 px-3 rounded bg-[#2F3B69] hover:bg-[#232D54] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{locatingGps ? 'Locating…' : 'Use Current GPS'}</span>
                </button>
                <button
                  type="button"
                  onClick={onRequestMapPick}
                  className="h-8 px-3 rounded border border-[#EA580C] bg-[#FFF7ED] hover:bg-[#FFEDD5] text-[#C2410C] text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <MapPinPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Select on Map</span>
                </button>
              </div>
            </div>

            {draft.coordinateSource === 'GPS' && (
              <div className="px-3 py-2 rounded bg-[#FFFBEB] border border-[#FDE68A] text-[11px] text-[#92400E]">
                <strong>Device GPS Coordinates:</strong> Ordinary phone/browser GPS is suitable for general POI mapping
                {draft.accuracyStr ? ` (reported accuracy ±${draft.accuracyStr}m)` : ''}, and is{' '}
                <strong>not</strong> survey-grade control.
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-[#434E72]">
                  Latitude (decimal deg) <span className="text-[#B91C1C]">*</span>
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={draft.latStr}
                  onChange={(e) =>
                    patch({
                      latStr: e.target.value,
                      displayDerivedFromProjected: false,
                    })
                  }
                  placeholder="-40.99245012"
                  className="w-full h-8 px-2.5 text-xs font-mono bg-[#F8F9FC] border border-[#D9DDEC] rounded text-[#1B2340]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-[#434E72]">
                  Longitude (decimal deg) <span className="text-[#B91C1C]">*</span>
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={draft.lngStr}
                  onChange={(e) =>
                    patch({
                      lngStr: e.target.value,
                      displayDerivedFromProjected: false,
                    })
                  }
                  placeholder="147.38912045"
                  className="w-full h-8 px-2.5 text-xs font-mono bg-[#F8F9FC] border border-[#D9DDEC] rounded text-[#1B2340]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-[#434E72]">
                  Elevation (m, optional)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={draft.elevationStr}
                  onChange={(e) => patch({ elevationStr: e.target.value })}
                  placeholder="e.g. 4.852"
                  className="w-full h-8 px-2.5 text-xs font-mono bg-[#F8F9FC] border border-[#D9DDEC] rounded text-[#1B2340]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-[#434E72]">
                  Coordinate Source
                </label>
                <select
                  value={draft.coordinateSource}
                  onChange={(e) =>
                    patch({ coordinateSource: e.target.value as CoordinateSource })
                  }
                  className="w-full h-8 px-2 text-xs bg-[#F8F9FC] border border-[#D9DDEC] rounded text-[#1B2340]"
                >
                  <option value="Manual">Manual Entry</option>
                  <option value="GPS">Device GPS</option>
                  <option value="Map">Map Selected</option>
                  <option value="Photo EXIF">Photo EXIF</option>
                  <option value="Import">Imported</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-[#434E72]">
                  Coordinate Reference System (leave blank if unspecified)
                </label>
                <input
                  type="text"
                  value={draft.crs}
                  onChange={(e) => patch({ crs: e.target.value })}
                  placeholder="e.g. WGS84, GDA2020, GDA2020 / MGA Zone 55"
                  className="w-full h-8 px-2.5 text-xs bg-[#F8F9FC] border border-[#D9DDEC] rounded text-[#1B2340]"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-[#434E72]">
                  Reported Horizontal Accuracy (m, optional)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={draft.accuracyStr}
                  onChange={(e) => patch({ accuracyStr: e.target.value })}
                  placeholder="e.g. 3.2 (GPS) or 0.015 (RTK)"
                  className="w-full h-8 px-2.5 text-xs font-mono bg-[#F8F9FC] border border-[#D9DDEC] rounded text-[#1B2340]"
                />
              </div>
            </div>
          </div>

          {/* Full 18-Field Ground Control Point Survey Control Section */}
          {isGcp && (
            <div className="border border-[#FECACA] bg-[#FEF2F2]/45 rounded-md p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-[#991B1B]">
                  <Layers className="w-4 h-4" aria-hidden="true" />
                  <span>Survey Control Specification (Ground Control Point)</span>
                </div>
                <div className="flex flex-wrap items-center gap-1 text-[10px]">
                  <span className="text-[#5E698E] font-semibold">CRS Presets:</span>
                  <button
                    type="button"
                    onClick={() => handleApplyCrsPreset('GDA2020 / MGA Zone 55', 'EPSG:7855')}
                    className="px-1.5 py-0.5 rounded bg-white border border-[#D9DDEC] hover:bg-[#ECEDF7] text-[#1B2340] font-semibold"
                  >
                    GDA2020 MGA55
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApplyCrsPreset('GDA94 / MGA Zone 55', 'EPSG:28355')}
                    className="px-1.5 py-0.5 rounded bg-white border border-[#D9DDEC] hover:bg-[#ECEDF7] text-[#1B2340] font-semibold"
                  >
                    GDA94 MGA55
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApplyCrsPreset('WGS84', 'EPSG:4326')}
                    className="px-1.5 py-0.5 rounded bg-white border border-[#D9DDEC] hover:bg-[#ECEDF7] text-[#1B2340] font-semibold"
                  >
                    WGS84
                  </button>
                </div>
              </div>

              {/* Projected Grid Coordinates + Explicit Map-Display Helper */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#434E72]">
                    Easting (original precision)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={draft.eastingStr}
                    onChange={(e) => patch({ eastingStr: e.target.value })}
                    placeholder="e.g. 532772.453"
                    className="w-full h-8 px-2.5 text-xs font-mono bg-white border border-[#D9DDEC] rounded text-[#1B2340]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#434E72]">
                    Northing (original precision)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={draft.northingStr}
                    onChange={(e) => patch({ northingStr: e.target.value })}
                    placeholder="e.g. 5462141.802"
                    className="w-full h-8 px-2.5 text-xs font-mono bg-white border border-[#D9DDEC] rounded text-[#1B2340]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#434E72]">
                    Surveyed Elevation (m)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={draft.gcpElevationStr}
                    onChange={(e) =>
                      patch({ gcpElevationStr: e.target.value, elevationStr: e.target.value })
                    }
                    placeholder="e.g. 4.852"
                    className="w-full h-8 px-2.5 text-xs font-mono bg-white border border-[#D9DDEC] rounded text-[#1B2340]"
                  />
                </div>
              </div>

              {/* Optional Explicit Projected -> Display Lat/Lng Converter */}
              <div className="flex flex-wrap items-center justify-between gap-2 bg-white/80 border border-[#E5E8F3] rounded px-3 py-2 text-[11px]">
                <span className="text-[#434E72]">
                  Have MGA Easting/Northing only? Compute map-display Lat/Lng while keeping original grid coordinates untouched:
                </span>
                <div className="flex items-center gap-1.5">
                  <label className="inline-flex items-center gap-1 text-[#434E72] font-semibold">
                    <span>MGA Zone</span>
                    <input
                      type="number"
                      min={49}
                      max={56}
                      value={mgaZoneHelper}
                      onChange={(e) => setMgaZoneHelper(Number(e.target.value) || 55)}
                      className="w-12 h-6 px-1.5 rounded border border-[#D9DDEC] font-mono text-center text-[#1B2340]"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={handleComputeDisplayFromMga}
                    className="h-6 px-2.5 rounded bg-[#2F3B69] hover:bg-[#232D54] text-white font-semibold"
                  >
                    Compute Display Lat/Lng
                  </button>
                </div>
              </div>

              {/* CRS, EPSG, Vertical Datum */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#434E72]">
                    Horizontal CRS (explicit)
                  </label>
                  <input
                    type="text"
                    value={draft.horizontalCrs}
                    onChange={(e) => patch({ horizontalCrs: e.target.value })}
                    placeholder="e.g. GDA2020 / MGA Zone 55"
                    className="w-full h-8 px-2.5 text-xs bg-white border border-[#D9DDEC] rounded text-[#1B2340]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#434E72]">
                    EPSG Code
                  </label>
                  <input
                    type="text"
                    value={draft.epsgCode}
                    onChange={(e) => patch({ epsgCode: e.target.value })}
                    placeholder="e.g. EPSG:7855"
                    className="w-full h-8 px-2.5 text-xs font-mono bg-white border border-[#D9DDEC] rounded text-[#1B2340]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#434E72]">
                    Vertical Datum
                  </label>
                  <input
                    type="text"
                    value={draft.verticalDatum}
                    onChange={(e) => patch({ verticalDatum: e.target.value })}
                    placeholder="e.g. AHD, AHD-TAS, Ellipsoidal"
                    className="w-full h-8 px-2.5 text-xs bg-white border border-[#D9DDEC] rounded text-[#1B2340]"
                  />
                </div>
              </div>

              {/* Survey Method, Equipment, Accuracies */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#434E72]">
                    Survey Method
                  </label>
                  <input
                    type="text"
                    value={draft.surveyMethod}
                    onChange={(e) => patch({ surveyMethod: e.target.value })}
                    placeholder="e.g. RTK GNSS, Total Station"
                    className="w-full h-8 px-2.5 text-xs bg-white border border-[#D9DDEC] rounded text-[#1B2340]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#434E72]">
                    Survey Equipment
                  </label>
                  <input
                    type="text"
                    value={draft.gcpEquipment}
                    onChange={(e) => patch({ gcpEquipment: e.target.value })}
                    placeholder="e.g. Trimble R12i"
                    className="w-full h-8 px-2.5 text-xs bg-white border border-[#D9DDEC] rounded text-[#1B2340]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#434E72]">
                    Horizontal Accuracy (m)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={draft.horizontalAccuracyStr}
                    onChange={(e) => patch({ horizontalAccuracyStr: e.target.value })}
                    placeholder="e.g. 0.015"
                    className="w-full h-8 px-2.5 text-xs font-mono bg-white border border-[#D9DDEC] rounded text-[#1B2340]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#434E72]">
                    Vertical Accuracy (m)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={draft.verticalAccuracyStr}
                    onChange={(e) => patch({ verticalAccuracyStr: e.target.value })}
                    placeholder="e.g. 0.025"
                    className="w-full h-8 px-2.5 text-xs font-mono bg-white border border-[#D9DDEC] rounded text-[#1B2340]"
                  />
                </div>
              </div>

              {/* Survey Date, Operator, Control Mark Description */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#434E72]">
                    Survey Date
                  </label>
                  <input
                    type="date"
                    value={draft.surveyDate}
                    onChange={(e) => patch({ surveyDate: e.target.value })}
                    className="w-full h-8 px-2.5 text-xs font-mono bg-white border border-[#D9DDEC] rounded text-[#1B2340]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#434E72]">
                    Survey Operator
                  </label>
                  <input
                    type="text"
                    value={draft.surveyOperator}
                    onChange={(e) => patch({ surveyOperator: e.target.value })}
                    placeholder="Surveyor name / firm"
                    className="w-full h-8 px-2.5 text-xs bg-white border border-[#D9DDEC] rounded text-[#1B2340]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#434E72]">
                    Control Point Photograph
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      ref={gcpPhotoInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleUploadGcpPhoto}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => gcpPhotoInputRef.current?.click()}
                      className="h-8 px-2.5 rounded border border-[#D9DDEC] bg-white hover:bg-[#F8F9FC] text-xs font-semibold text-[#1B2340] inline-flex items-center gap-1.5"
                    >
                      <Camera className="w-3.5 h-3.5 text-[#B91C1C]" aria-hidden="true" />
                      <span>{draft.controlPhotoUrl ? 'Replace Photo' : 'Upload Photo'}</span>
                    </button>
                    {draft.controlPhotoUrl && (
                      <button
                        type="button"
                        onClick={() => patch({ controlPhotoUrl: '', controlPhotoName: '' })}
                        className="text-[11px] text-[#B91C1C] hover:underline font-semibold"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {draft.controlPhotoUrl && (
                <div className="flex items-center gap-3 bg-white border border-[#D9DDEC] rounded p-2">
                  <img
                    src={draft.controlPhotoUrl}
                    alt="Control mark"
                    className="w-16 h-12 object-cover rounded border"
                  />
                  <div className="text-xs text-[#1B2340] truncate">
                    <div className="font-semibold truncate">
                      {draft.controlPhotoName || 'Control point photograph'}
                    </div>
                    <div className="text-[11px] text-[#15803D]">Attached to survey control record</div>
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-[#434E72]">
                  Control Mark Physical Description
                </label>
                <input
                  type="text"
                  value={draft.controlDescription}
                  onChange={(e) => patch({ controlDescription: e.target.value })}
                  placeholder="e.g. Brass survey plaque flush in concrete pad / painted checkerboard target"
                  className="w-full h-8 px-2.5 text-xs bg-white border border-[#D9DDEC] rounded text-[#1B2340]"
                />
              </div>

              {/* Verification Status, Date, Notes */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[#FECACA]">
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-[#991B1B]">
                    Verification Status
                  </label>
                  <select
                    value={draft.verificationStatus}
                    onChange={(e) =>
                      patch({ verificationStatus: e.target.value as GcpVerificationStatus })
                    }
                    className="w-full h-8 px-2 text-xs font-bold bg-white border border-[#D9DDEC] rounded text-[#1B2340]"
                  >
                    <option value="Proposed">Proposed</option>
                    <option value="Measured">Measured</option>
                    <option value="Verified">Verified</option>
                    <option value="Retired">Retired</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#434E72]">
                    Verification Date
                  </label>
                  <input
                    type="date"
                    value={draft.verificationDate}
                    onChange={(e) => patch({ verificationDate: e.target.value })}
                    className="w-full h-8 px-2.5 text-xs font-mono bg-white border border-[#D9DDEC] rounded text-[#1B2340]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#434E72]">
                    Verification Notes
                  </label>
                  <input
                    type="text"
                    value={draft.verificationNotes}
                    onChange={(e) => patch({ verificationNotes: e.target.value })}
                    placeholder="Check shots, residuals, datum checks…"
                    className="w-full h-8 px-2.5 text-xs bg-white border border-[#D9DDEC] rounded text-[#1B2340]"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Media, Photo EXIF Upload, 360 Viewer URL & Notes */}
          <div className="border-t border-[#D9DDEC] pt-4 space-y-3">
            <h3 className="text-xs font-bold text-[#1B2340]">
              Photographs, EXIF GPS Extraction &amp; 360° / External Links
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-[#434E72]">
                  360° Photo Viewer URL
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="url"
                    value={draft.pano360Url}
                    onChange={(e) => patch({ pano360Url: e.target.value })}
                    placeholder="https://..."
                    className="flex-1 h-8 px-2.5 text-xs bg-[#F8F9FC] border border-[#D9DDEC] rounded text-[#1B2340]"
                  />
                  {draft.pano360Url.trim() && (
                    <a
                      href={draft.pano360Url.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-2.5 rounded border border-[#C4B5FD] bg-[#F5F3FF] text-[#6D28D9] text-xs font-semibold inline-flex items-center gap-1 shrink-0"
                    >
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      <span>Open</span>
                    </a>
                  )}
                </div>
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-[#434E72]">
                  Street View / External Link (optional)
                </label>
                <input
                  type="url"
                  value={draft.streetViewUrl}
                  onChange={(e) => patch({ streetViewUrl: e.target.value })}
                  placeholder="https://maps.google.com/..."
                  className="w-full h-8 px-2.5 text-xs bg-[#F8F9FC] border border-[#D9DDEC] rounded text-[#1B2340]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-[11px] font-semibold text-[#434E72]">
                  Photographs / Attachments (automatically reads JPEG EXIF GPS if present)
                </label>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleUploadPoiPhoto}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="h-7 px-2.5 rounded border border-[#C2C8DF] bg-white hover:bg-[#ECEDF7] text-[#2F3B69] text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Upload Photo &amp; Check EXIF</span>
                </button>
              </div>

              {draft.photos.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {draft.photos.map((photo) => (
                    <div
                      key={photo.id}
                      className="flex items-center justify-between gap-2 p-2 rounded border border-[#D9DDEC] bg-[#F8F9FC]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <img
                          src={photo.dataUrl}
                          alt={photo.name}
                          className="w-12 h-10 object-cover rounded border shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#1B2340] truncate">
                            {photo.name}
                          </div>
                          <div className="text-[10px] text-[#5E698E]">
                            {photo.exifExtracted ? 'EXIF GPS extracted' : 'No EXIF GPS in file'}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          patch({
                            photos: draft.photos.filter((p) => p.id !== photo.id),
                          })
                        }
                        className="w-6 h-6 rounded text-[#5E698E] hover:text-[#B91C1C] inline-flex items-center justify-center shrink-0"
                        title="Remove photo"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-[#434E72]">
                  Field Notes
                </label>
                <textarea
                  rows={2}
                  value={draft.notes}
                  onChange={(e) => patch({ notes: e.target.value })}
                  placeholder="Additional notes, camera height, orientation, site conditions…"
                  className="w-full p-2.5 text-xs text-[#1B2340] bg-[#F8F9FC] border border-[#D9DDEC] rounded resize-y"
                />
              </div>
              <div className="space-y-2">
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#434E72]">
                    Equipment / Camera (optional)
                  </label>
                  <input
                    type="text"
                    value={draft.equipment}
                    onChange={(e) => patch({ equipment: e.target.value })}
                    placeholder="e.g. Insta360 X4, DJI Mavic 3 Pro"
                    className="w-full h-8 px-2.5 text-xs bg-[#F8F9FC] border border-[#D9DDEC] rounded text-[#1B2340]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-[#434E72]">
                    Tags (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={draft.tagsStr}
                    onChange={(e) => patch({ tagsStr: e.target.value })}
                    placeholder="e.g. foreshore, virtual-tour, north"
                    className="w-full h-8 px-2.5 text-xs bg-[#F8F9FC] border border-[#D9DDEC] rounded text-[#1B2340]"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Footer Actions */}
          <div className="pt-4 border-t border-[#D9DDEC] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded border border-[#D9DDEC] bg-white text-[#434E72] text-xs font-semibold hover:bg-[#F8F9FC]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className={`h-9 px-5 rounded text-white text-xs font-semibold shadow-xs inline-flex items-center gap-1.5 ${
                isGcp
                  ? 'bg-[#B91C1C] hover:bg-[#991B1B]'
                  : 'bg-[#2F3B69] hover:bg-[#232D54]'
              }`}
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {draft.editingId
                  ? isGcp
                    ? 'Save GCP Changes'
                    : 'Save Point Changes'
                  : isGcp
                  ? 'Save Ground Control Point'
                  : 'Save Point of Interest'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
