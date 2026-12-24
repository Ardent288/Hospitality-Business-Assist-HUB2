import React, { useMemo, useState } from 'react';
import {
  Building2,
  FolderPlus,
  Pencil,
  Plus,
  Save,
  Smartphone,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CaptureLookupPreset,
  CaptureProject,
  CaptureProperty,
  CaptureRecord,
} from '../capture/captureTypes';

export interface UnifiedCapturePropertyOption {
  id: string;
  name: string;
  code?: string;
  propertyType: string;
  location?: string;
  notes?: string;
  isSystemProperty: boolean;
}

export const DEFAULT_PROJECT_TYPES = [
  'Field Capture',
  'Site Inspection',
  'Drone Survey',
  'Capital Works',
  'Maintenance',
  'Compliance & Audit',
  'Development',
  'Other',
];

export const DEFAULT_PROPERTY_TYPES = [
  'Caravan Park',
  'Hospitality Property',
  'Council Site / Reserve',
  'Client Property',
  'Field / Survey Site',
  'Infrastructure Asset',
  'Other',
];

export const DEFAULT_QUICK_TAGS = [
  'inspection',
  'maintenance',
  'plumbing',
  'electrical',
  'safety',
  'drone',
  'gcp',
  'capital-works',
  'council',
];

export const DEFAULT_SOURCE_DEVICES = [
  'Phone / Tablet',
  'DJI Drone',
  '360 Camera',
  'GNSS / Survey Rover',
  'Desktop / Office',
];

function slugCode(input: string, prefix: string): string {
  const cleaned = input
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  return cleaned ? `${prefix}-${cleaned}` : `${prefix}-${Date.now().toString(36).toUpperCase()}`;
}

export interface CaptureSetupManagerProps {
  initialTab?: 'projects' | 'properties' | 'presets';
  organisationId: string;
  projects: CaptureProject[];
  customProperties: CaptureProperty[];
  allPropertyOptions: UnifiedCapturePropertyOption[];
  presets: CaptureLookupPreset[];
  records: CaptureRecord[];
  canManage: boolean;
  emulatorRestricted: boolean;
  onSaveProject: (project: CaptureProject) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onSaveProperty: (property: CaptureProperty) => Promise<void>;
  onDeleteProperty: (propertyId: string) => Promise<void>;
  onAddPreset: (kind: CaptureLookupPreset['kind'], label: string) => Promise<void>;
  onDeletePreset: (presetId: string) => Promise<void>;
  onClose: () => void;
}

export const CaptureSetupManager: React.FC<CaptureSetupManagerProps> = ({
  initialTab = 'projects',
  organisationId,
  projects,
  customProperties,
  allPropertyOptions,
  presets,
  records,
  canManage,
  emulatorRestricted,
  onSaveProject,
  onDeleteProject,
  onSaveProperty,
  onDeleteProperty,
  onAddPreset,
  onDeletePreset,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'projects' | 'properties' | 'presets'>(initialTab);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Project form state
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [projectName, setProjectName] = useState('');
  const [projectCode, setProjectCode] = useState('');
  const [projectType, setProjectType] = useState('Field Capture');
  const [projectStatus, setProjectStatus] = useState<CaptureProject['status']>('ACTIVE');
  const [projectDescription, setProjectDescription] = useState('');
  const [projectPropertyIds, setProjectPropertyIds] = useState<string[]>([]);

  // Property form state
  const [editingPropertyId, setEditingPropertyId] = useState<string | null>(null);
  const [propertyName, setPropertyName] = useState('');
  const [propertyCode, setPropertyCode] = useState('');
  const [propertyType, setPropertyType] = useState('Caravan Park');
  const [propertyLocation, setPropertyLocation] = useState('');
  const [propertyNotes, setPropertyNotes] = useState('');

  // Preset inputs
  const [newTagInput, setNewTagInput] = useState('');
  const [newDeviceInput, setNewDeviceInput] = useState('');
  const [newProjectTypeInput, setNewProjectTypeInput] = useState('');

  const customProjectTypes = useMemo(
    () => presets.filter((item) => item.kind === 'PROJECT_TYPE'),
    [presets]
  );
  const customTags = useMemo(
    () => presets.filter((item) => item.kind === 'TAG'),
    [presets]
  );
  const customDevices = useMemo(
    () => presets.filter((item) => item.kind === 'DEVICE'),
    [presets]
  );

  const projectTypeOptions = useMemo(() => {
    const merged = [...DEFAULT_PROJECT_TYPES];
    for (const preset of customProjectTypes) {
      if (!merged.some((t) => t.toLowerCase() === preset.label.toLowerCase())) {
        merged.push(preset.label);
      }
    }
    return merged;
  }, [customProjectTypes]);

  const recordCountByProject = useMemo(() => {
    const map = new Map<string, number>();
    for (const record of records) {
      if (record.projectId) map.set(record.projectId, (map.get(record.projectId) ?? 0) + 1);
    }
    return map;
  }, [records]);

  const recordCountByProperty = useMemo(() => {
    const map = new Map<string, number>();
    for (const record of records) {
      if (record.propertyId) map.set(record.propertyId, (map.get(record.propertyId) ?? 0) + 1);
    }
    return map;
  }, [records]);

  const resetProjectForm = () => {
    setEditingProjectId(null);
    setProjectName('');
    setProjectCode('');
    setProjectType('Field Capture');
    setProjectStatus('ACTIVE');
    setProjectDescription('');
    setProjectPropertyIds([]);
    setError('');
  };

  const startEditProject = (project: CaptureProject) => {
    setEditingProjectId(project.projectId);
    setProjectName(project.name);
    setProjectCode(project.projectId);
    setProjectType(project.projectType || 'Field Capture');
    setProjectStatus(project.status);
    setProjectDescription(project.description ?? '');
    setProjectPropertyIds(project.propertyIds ? [...project.propertyIds] : []);
    setError('');
  };

  const handleProjectSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canManage) return;
    const cleanName = projectName.trim();
    if (!cleanName) {
      setError('Project name is required.');
      return;
    }
    const existing = editingProjectId
      ? projects.find((item) => item.projectId === editingProjectId)
      : undefined;
    const rawId = editingProjectId
      ? editingProjectId
      : projectCode.trim()
        ? projectCode.trim().toUpperCase().replace(/[^A-Z0-9_-]+/g, '-')
        : slugCode(cleanName, 'PROJ');
    if (!editingProjectId && projects.some((item) => item.projectId === rawId)) {
      setError(`A project with code "${rawId}" already exists.`);
      return;
    }
    const now = new Date().toISOString();
    const project: CaptureProject = {
      projectId: rawId,
      organisationId: existing?.organisationId ?? organisationId,
      name: cleanName,
      description: projectDescription.trim() || undefined,
      projectType: projectType.trim() || 'Field Capture',
      status: projectStatus,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      propertyIds: projectPropertyIds.length > 0 ? [...projectPropertyIds] : undefined,
    };
    setBusy(true);
    setError('');
    try {
      await onSaveProject(project);
      resetProjectForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Project could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  const resetPropertyForm = () => {
    setEditingPropertyId(null);
    setPropertyName('');
    setPropertyCode('');
    setPropertyType('Caravan Park');
    setPropertyLocation('');
    setPropertyNotes('');
    setError('');
  };

  const startEditProperty = (property: CaptureProperty) => {
    setEditingPropertyId(property.propertyId);
    setPropertyName(property.name);
    setPropertyCode(property.code ?? property.propertyId);
    setPropertyType(property.propertyType || 'Caravan Park');
    setPropertyLocation(property.location ?? '');
    setPropertyNotes(property.notes ?? '');
    setError('');
  };

  const handlePropertySubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canManage) return;
    const cleanName = propertyName.trim();
    if (!cleanName) {
      setError('Property or site name is required.');
      return;
    }
    const existing = editingPropertyId
      ? customProperties.find((item) => item.propertyId === editingPropertyId)
      : undefined;
    const cleanCode = propertyCode.trim().toUpperCase().replace(/[^A-Z0-9_-]+/g, '-');
    const rawId = editingPropertyId
      ? editingPropertyId
      : cleanCode || slugCode(cleanName, 'SITE');
    if (!editingPropertyId && allPropertyOptions.some((item) => item.id.toUpperCase() === rawId.toUpperCase())) {
      setError(`A property with code "${rawId}" already exists.`);
      return;
    }
    const now = new Date().toISOString();
    const property: CaptureProperty = {
      propertyId: rawId,
      organisationId: existing?.organisationId ?? organisationId,
      name: cleanName,
      code: cleanCode || rawId,
      propertyType: propertyType.trim() || 'Caravan Park',
      location: propertyLocation.trim() || undefined,
      notes: propertyNotes.trim() || undefined,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    setBusy(true);
    setError('');
    try {
      await onSaveProperty(property);
      resetPropertyForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Property could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddPresetSubmit = async (
    kind: CaptureLookupPreset['kind'],
    value: string,
    clear: () => void
  ) => {
    const trimmed = value.trim();
    if (!trimmed || !canManage) return;
    if (presets.some((item) => item.kind === kind && item.label.toLowerCase() === trimmed.toLowerCase())) {
      setError(`"${trimmed}" is already saved.`);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onAddPreset(kind, trimmed);
      clear();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Item could not be added.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto bg-studio-surface border border-studio-border rounded-md overflow-hidden">
      <div className="px-4 py-3 border-b border-studio-border flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-studio-ink">Manage Capture Projects, Properties & Setup</h2>
          <p className="text-[11px] text-studio-ink-muted mt-0.5">
            Add projects, properties/sites, reusable tags, source devices, and project types for field captures.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close setup manager"
          className="w-9 h-9 rounded border border-studio-border-strong inline-flex items-center justify-center shrink-0 hover:bg-studio-muted"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-4 pt-3 border-b border-studio-border bg-studio-muted/60 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => { setActiveTab('projects'); setError(''); }}
          className={`px-3 py-2 text-xs font-bold border-b-2 inline-flex items-center gap-1.5 transition-colors ${
            activeTab === 'projects'
              ? 'border-studio-accent text-studio-ink bg-studio-surface rounded-t'
              : 'border-transparent text-studio-ink-muted hover:text-studio-ink'
          }`}
        >
          <FolderPlus className="w-3.5 h-3.5" /> Projects ({projects.length})
        </button>
        <button
          type="button"
          onClick={() => { setActiveTab('properties'); setError(''); }}
          className={`px-3 py-2 text-xs font-bold border-b-2 inline-flex items-center gap-1.5 transition-colors ${
            activeTab === 'properties'
              ? 'border-studio-accent text-studio-ink bg-studio-surface rounded-t'
              : 'border-transparent text-studio-ink-muted hover:text-studio-ink'
          }`}
        >
          <Building2 className="w-3.5 h-3.5" /> Properties & Sites ({allPropertyOptions.length})
        </button>
        <button
          type="button"
          onClick={() => { setActiveTab('presets'); setError(''); }}
          className={`px-3 py-2 text-xs font-bold border-b-2 inline-flex items-center gap-1.5 transition-colors ${
            activeTab === 'presets'
              ? 'border-studio-accent text-studio-ink bg-studio-surface rounded-t'
              : 'border-transparent text-studio-ink-muted hover:text-studio-ink'
          }`}
        >
          <Tag className="w-3.5 h-3.5" /> Tags, Devices & Types ({presets.length})
        </button>
      </div>

      {error && (
        <div className="mx-4 mt-3 border border-red-200 dark:border-red-800/70 bg-red-50/70 dark:bg-red-950/30 rounded p-2.5 text-xs text-red-800 dark:text-red-300">
          {error}
        </div>
      )}

      <div className="p-4">
        {activeTab === 'projects' && (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4">
            <form onSubmit={(e) => void handleProjectSubmit(e)} className="border border-studio-border rounded p-3.5 space-y-3 bg-studio-surface">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wide text-studio-accent-ink">
                  {editingProjectId ? 'Edit Project' : 'Add New Project'}
                </h3>
                {editingProjectId && (
                  <button type="button" onClick={resetProjectForm} className="text-[11px] font-semibold text-studio-ink-muted hover:text-studio-ink">
                    Cancel edit
                  </button>
                )}
              </div>
              <label className="block text-xs font-semibold text-studio-ink-secondary">
                Project Name *
                <input
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="e.g. Bridport Foreshore Upgrade"
                  className="mt-1 w-full h-10 rounded border border-studio-border-strong bg-studio-surface px-3 text-sm"
                  disabled={!canManage}
                />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs font-semibold text-studio-ink-secondary">
                  Project Code (optional)
                  <input
                    value={projectCode}
                    onChange={(e) => setProjectCode(e.target.value)}
                    placeholder="Auto-generated if blank"
                    disabled={!canManage || Boolean(editingProjectId)}
                    className="mt-1 w-full h-10 rounded border border-studio-border-strong bg-studio-surface px-3 text-sm text-studio-ink disabled:bg-studio-muted"
                  />
                </label>
                <label className="block text-xs font-semibold text-studio-ink-secondary">
                  Project Type
                  <select
                    value={projectType}
                    onChange={(e) => setProjectType(e.target.value)}
                    disabled={!canManage}
                    className="mt-1 w-full h-10 rounded border border-studio-border-strong bg-studio-surface px-3 text-sm"
                  >
                    {projectTypeOptions.map((type) => (
                      <option key={type} value={type}>{type}</option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block text-xs font-semibold text-studio-ink-secondary">
                Status
                <select
                  value={projectStatus}
                  onChange={(e) => setProjectStatus(e.target.value as CaptureProject['status'])}
                  disabled={!canManage}
                  className="mt-1 w-full h-10 rounded border border-studio-border-strong bg-studio-surface px-3 text-sm"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="DRAFT">DRAFT</option>
                  <option value="PAUSED">PAUSED</option>
                  <option value="CLOSED">CLOSED</option>
                </select>
              </label>
              <div>
                <p className="text-xs font-semibold text-studio-ink-secondary mb-1.5">Linked Properties (optional)</p>
                <div className="flex flex-wrap gap-2">
                  {allPropertyOptions.map((prop) => {
                    const checked = projectPropertyIds.includes(prop.id);
                    return (
                      <label
                        key={prop.id}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs cursor-pointer ${
                          checked ? 'border-studio-accent bg-studio-accent-tint text-studio-ink font-semibold' : 'border-studio-border bg-studio-surface text-studio-ink-muted'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!canManage}
                          onChange={(e) =>
                            setProjectPropertyIds((current) =>
                              e.target.checked
                                ? [...current, prop.id]
                                : current.filter((id) => id !== prop.id)
                            )
                          }
                        />
                        <span>{prop.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <label className="block text-xs font-semibold text-studio-ink-secondary">
                Description / Notes
                <textarea
                  value={projectDescription}
                  onChange={(e) => setProjectDescription(e.target.value)}
                  placeholder="Scope, client, location notes or purpose"
                  className="mt-1 w-full min-h-20 rounded border border-studio-border-strong bg-studio-surface px-3 py-2 text-sm"
                  disabled={!canManage}
                />
              </label>
              <button
                type="submit"
                disabled={!canManage || busy}
                className="h-10 px-4 rounded bg-studio-accent text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50"
              >
                {editingProjectId ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                {editingProjectId ? 'Save Project Changes' : 'Add Project'}
              </button>
            </form>

            <div className="border border-studio-border rounded overflow-hidden">
              <div className="px-3.5 py-2.5 bg-studio-muted/60 border-b border-studio-border text-xs font-bold text-studio-ink">
                Saved Projects ({projects.length})
              </div>
              <div className="divide-y divide-studio-border max-h-[460px] overflow-y-auto">
                {projects.length === 0 ? (
                  <p className="p-6 text-center text-xs text-studio-ink-muted">No projects yet. Add one on the left.</p>
                ) : projects.map((project) => {
                  const linkedCount = recordCountByProject.get(project.projectId) ?? 0;
                  return (
                    <div key={project.projectId} className="p-3 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-bold text-studio-ink">{project.name}</p>
                          <span className="px-1.5 py-0.5 rounded bg-studio-accent-tint text-studio-accent-ink text-[10px] font-bold">
                            {project.status}
                          </span>
                        </div>
                        <p className="text-[11px] text-studio-ink-muted mt-0.5">
                          {project.projectId} · {project.projectType} · {linkedCount} capture{linkedCount === 1 ? '' : 's'}
                        </p>
                        {project.propertyIds && project.propertyIds.length > 0 && (
                          <p className="text-[11px] text-studio-ink-secondary mt-1">
                            Properties: {project.propertyIds.map((id) => allPropertyOptions.find((p) => p.id === id)?.name ?? id).join(', ')}
                          </p>
                        )}
                        {project.description && (
                          <p className="text-[11px] text-studio-ink-muted mt-1">{project.description}</p>
                        )}
                      </div>
                      {canManage && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => startEditProject(project)}
                            aria-label={`Edit ${project.name}`}
                            className="w-8 h-8 rounded border border-studio-border-strong inline-flex items-center justify-center hover:bg-studio-muted"
                          >
                            <Pencil className="w-3.5 h-3.5 text-studio-accent-ink" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm(`Delete project "${project.name}"? Existing capture records will keep their data.`)) {
                                void onDeleteProject(project.projectId);
                              }
                            }}
                            aria-label={`Delete ${project.name}`}
                            className="w-8 h-8 rounded border border-red-200 dark:border-red-800/70 inline-flex items-center justify-center hover:bg-red-50 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-red-800 dark:text-red-300" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'properties' && (
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4">
            <form onSubmit={(e) => void handlePropertySubmit(e)} className="border border-studio-border rounded p-3.5 space-y-3 bg-studio-surface">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wide text-studio-accent-ink">
                  {editingPropertyId ? 'Edit Capture Property / Site' : 'Add New Property / Site'}
                </h3>
                {editingPropertyId && (
                  <button type="button" onClick={resetPropertyForm} className="text-[11px] font-semibold text-studio-ink-muted hover:text-studio-ink">
                    Cancel edit
                  </button>
                )}
              </div>
              {emulatorRestricted && (
                <p className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded p-2">
                  Emulator sync mode restricts cloud sync to assigned emulator properties; custom properties remain local.
                </p>
              )}
              <label className="block text-xs font-semibold text-studio-ink-secondary">
                Property / Site Name *
                <input
                  value={propertyName}
                  onChange={(e) => setPropertyName(e.target.value)}
                  placeholder="e.g. Scottsdale Caravan Park"
                  className="mt-1 w-full h-10 rounded border border-studio-border-strong bg-studio-surface px-3 text-sm"
                  disabled={!canManage}
                />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs font-semibold text-studio-ink-secondary">
                  Short Code (optional)
                  <input
                    value={propertyCode}
                    onChange={(e) => setPropertyCode(e.target.value)}
                    placeholder="e.g. SCP"
                    disabled={!canManage || Boolean(editingPropertyId)}
                    className="mt-1 w-full h-10 rounded border border-studio-border-strong bg-studio-surface px-3 text-sm text-studio-ink disabled:bg-studio-muted"
                  />
                </label>
                <label className="block text-xs font-semibold text-studio-ink-secondary">
                  Property Type
                  <select
                    value={propertyType}
                    onChange={(e) => setPropertyType(e.target.value)}
                    disabled={!canManage}
                    className="mt-1 w-full h-10 rounded border border-studio-border-strong bg-studio-surface px-3 text-sm"
                  >
                    {DEFAULT_PROPERTY_TYPES.map((type) => (
                      <option key={type} value={type}>{type}</option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block text-xs font-semibold text-studio-ink-secondary">
                Location / Address (optional)
                <input
                  value={propertyLocation}
                  onChange={(e) => setPropertyLocation(e.target.value)}
                  placeholder="e.g. Bridport TAS 7262"
                  className="mt-1 w-full h-10 rounded border border-studio-border-strong bg-studio-surface px-3 text-sm"
                  disabled={!canManage}
                />
              </label>
              <label className="block text-xs font-semibold text-studio-ink-secondary">
                Notes (optional)
                <textarea
                  value={propertyNotes}
                  onChange={(e) => setPropertyNotes(e.target.value)}
                  placeholder="Site access notes, manager contact, or reference details"
                  className="mt-1 w-full min-h-20 rounded border border-studio-border-strong bg-studio-surface px-3 py-2 text-sm"
                  disabled={!canManage}
                />
              </label>
              <button
                type="submit"
                disabled={!canManage || busy}
                className="h-10 px-4 rounded bg-studio-accent text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50"
              >
                {editingPropertyId ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                {editingPropertyId ? 'Save Property Changes' : 'Add Property / Site'}
              </button>
            </form>

            <div className="border border-studio-border rounded overflow-hidden">
              <div className="px-3.5 py-2.5 bg-studio-muted/60 border-b border-studio-border text-xs font-bold text-studio-ink">
                Available Properties & Sites ({allPropertyOptions.length})
              </div>
              <div className="divide-y divide-studio-border max-h-[460px] overflow-y-auto">
                {allPropertyOptions.map((prop) => {
                  const linkedCount = recordCountByProperty.get(prop.id) ?? 0;
                  const customObj = customProperties.find((c) => c.propertyId === prop.id);
                  return (
                    <div key={prop.id} className="p-3 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-bold text-studio-ink">{prop.name}</p>
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            prop.isSystemProperty ? 'bg-studio-accent-tint text-studio-accent-ink' : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                          }`}>
                            {prop.isSystemProperty ? 'HBA Property' : 'Custom Site'}
                          </span>
                        </div>
                        <p className="text-[11px] text-studio-ink-muted mt-0.5">
                          {prop.id} · {prop.propertyType} · {linkedCount} capture{linkedCount === 1 ? '' : 's'}
                        </p>
                        {prop.location && <p className="text-[11px] text-studio-ink-secondary mt-0.5">{prop.location}</p>}
                        {prop.notes && <p className="text-[11px] text-studio-ink-muted mt-0.5">{prop.notes}</p>}
                      </div>
                      {canManage && customObj && (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => startEditProperty(customObj)}
                            aria-label={`Edit ${prop.name}`}
                            className="w-8 h-8 rounded border border-studio-border-strong inline-flex items-center justify-center hover:bg-studio-muted"
                          >
                            <Pencil className="w-3.5 h-3.5 text-studio-accent-ink" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm(`Delete custom property "${prop.name}"? Existing capture records will keep their data.`)) {
                                void onDeleteProperty(customObj.propertyId);
                              }
                            }}
                            aria-label={`Delete ${prop.name}`}
                            className="w-8 h-8 rounded border border-red-200 dark:border-red-800/70 inline-flex items-center justify-center hover:bg-red-50 dark:hover:bg-red-950/40"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-red-800 dark:text-red-300" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'presets' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Quick Tags */}
            <div className="border border-studio-border rounded p-3.5 bg-studio-surface space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wide text-studio-accent-ink inline-flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5" /> Quick Tags
              </h3>
              <p className="text-[11px] text-studio-ink-muted">
                One-click tags shown in the New/Edit Capture form.
              </p>
              <div className="flex gap-1.5">
                <input
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleAddPresetSubmit('TAG', newTagInput, () => setNewTagInput(''));
                    }
                  }}
                  placeholder="Add tag (e.g. foreshore)"
                  disabled={!canManage}
                  className="flex-1 min-w-0 h-9 rounded border border-studio-border-strong bg-studio-surface px-2.5 text-xs"
                />
                <button
                  type="button"
                  disabled={!canManage || busy || !newTagInput.trim()}
                  onClick={() => void handleAddPresetSubmit('TAG', newTagInput, () => setNewTagInput(''))}
                  className="h-9 px-2.5 rounded bg-studio-accent text-white text-xs font-bold disabled:opacity-50"
                >
                  Add
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {DEFAULT_QUICK_TAGS.map((tag) => (
                  <span key={tag} className="px-2 py-0.5 rounded bg-studio-accent-tint text-studio-ink-secondary text-[11px]">
                    #{tag}
                  </span>
                ))}
                {customTags.map((preset) => (
                  <span key={preset.presetId} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300 text-[11px] font-semibold">
                    #{preset.label}
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => void onDeletePreset(preset.presetId)}
                        aria-label={`Remove tag ${preset.label}`}
                        className="hover:text-red-800 dark:hover:text-red-300"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                ))}
              </div>
            </div>

            {/* Source Devices */}
            <div className="border border-studio-border rounded p-3.5 bg-studio-surface space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wide text-studio-accent-ink inline-flex items-center gap-1.5">
                <Smartphone className="w-3.5 h-3.5" /> Source Devices
              </h3>
              <p className="text-[11px] text-studio-ink-muted">
                Quick-select capture hardware (drones, phones, 360 cameras, GNSS rovers).
              </p>
              <div className="flex gap-1.5">
                <input
                  value={newDeviceInput}
                  onChange={(e) => setNewDeviceInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleAddPresetSubmit('DEVICE', newDeviceInput, () => setNewDeviceInput(''));
                    }
                  }}
                  placeholder="e.g. DJI Mini 4 Pro"
                  disabled={!canManage}
                  className="flex-1 min-w-0 h-9 rounded border border-studio-border-strong bg-studio-surface px-2.5 text-xs"
                />
                <button
                  type="button"
                  disabled={!canManage || busy || !newDeviceInput.trim()}
                  onClick={() => void handleAddPresetSubmit('DEVICE', newDeviceInput, () => setNewDeviceInput(''))}
                  className="h-9 px-2.5 rounded bg-studio-accent text-white text-xs font-bold disabled:opacity-50"
                >
                  Add
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {DEFAULT_SOURCE_DEVICES.map((device) => (
                  <span key={device} className="px-2 py-0.5 rounded bg-studio-accent-tint text-studio-ink-secondary text-[11px]">
                    {device}
                  </span>
                ))}
                {customDevices.map((preset) => (
                  <span key={preset.presetId} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300 text-[11px] font-semibold">
                    {preset.label}
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => void onDeletePreset(preset.presetId)}
                        aria-label={`Remove device ${preset.label}`}
                        className="hover:text-red-800 dark:hover:text-red-300"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                ))}
              </div>
            </div>

            {/* Project Types */}
            <div className="border border-studio-border rounded p-3.5 bg-studio-surface space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wide text-studio-accent-ink inline-flex items-center gap-1.5">
                <FolderPlus className="w-3.5 h-3.5" /> Project Types
              </h3>
              <p className="text-[11px] text-studio-ink-muted">
                Custom categories available when creating or editing projects.
              </p>
              <div className="flex gap-1.5">
                <input
                  value={newProjectTypeInput}
                  onChange={(e) => setNewProjectTypeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleAddPresetSubmit('PROJECT_TYPE', newProjectTypeInput, () => setNewProjectTypeInput(''));
                    }
                  }}
                  placeholder="e.g. Environmental Survey"
                  disabled={!canManage}
                  className="flex-1 min-w-0 h-9 rounded border border-studio-border-strong bg-studio-surface px-2.5 text-xs"
                />
                <button
                  type="button"
                  disabled={!canManage || busy || !newProjectTypeInput.trim()}
                  onClick={() => void handleAddPresetSubmit('PROJECT_TYPE', newProjectTypeInput, () => setNewProjectTypeInput(''))}
                  className="h-9 px-2.5 rounded bg-studio-accent text-white text-xs font-bold disabled:opacity-50"
                >
                  Add
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {DEFAULT_PROJECT_TYPES.map((type) => (
                  <span key={type} className="px-2 py-0.5 rounded bg-studio-accent-tint text-studio-ink-secondary text-[11px]">
                    {type}
                  </span>
                ))}
                {customProjectTypes.map((preset) => (
                  <span key={preset.presetId} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300 text-[11px] font-semibold">
                    {preset.label}
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => void onDeletePreset(preset.presetId)}
                        aria-label={`Remove project type ${preset.label}`}
                        className="hover:text-red-800 dark:hover:text-red-300"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
