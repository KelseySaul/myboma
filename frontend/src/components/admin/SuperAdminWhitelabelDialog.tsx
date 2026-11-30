import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Camera, Check, Loader2, Palette, Sparkles, Type } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  BRAND_FONTS,
  getBrandFontOption,
  HEX_COLOR_RE,
  type BrandFontId,
  type PlatformBranding,
} from '../../../../shared/whitelabel';
import { updatePlatformBranding, uploadFile, whitelabelClientUser } from '../../lib/api';
import { resolveMediaUrl } from '../../lib/fileUrl';
import PhotoCaptureControl from '../PhotoCaptureControl';

export interface WhitelabelTargetClient {
  uid: string;
  displayName: string;
  email: string;
  role: string;
  platformId?: string | null;
}

export interface WhitelabelTargetPlatform extends PlatformBranding {
  id: string;
  name: string;
  slug?: string;
  ownerEmail?: string | null;
}

interface SuperAdminWhitelabelDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Edit an existing platform directly, or whitelabel a specific client account. */
  platform?: WhitelabelTargetPlatform | null;
  client?: WhitelabelTargetClient | null;
  /** Optional list of eligible clients when launching "Whitelabel client" from Platforms tab. */
  eligibleClients?: WhitelabelTargetClient[];
  onSaved: (updatedPlatform: WhitelabelTargetPlatform, clientUid?: string) => void;
}

const COLOR_PRESETS = [
  { label: 'Obsidian & Gold', primary: '#18181B', secondary: '#B45309' },
  { label: 'Forest & Sage', primary: '#14532D', secondary: '#0F766E' },
  { label: 'Navy & Slate', primary: '#1E3A8A', secondary: '#0284C7' },
  { label: 'Burgundy & Rose', primary: '#881337', secondary: '#BE123C' },
  { label: 'Terracotta & Ink', primary: '#9A3412', secondary: '#27272A' },
  { label: 'MyBoma Violet', primary: '#5B21B6', secondary: '#7C3AED' },
];

export default function SuperAdminWhitelabelDialog({
  open,
  onOpenChange,
  platform,
  client,
  eligibleClients = [],
  onSaved,
}: SuperAdminWhitelabelDialogProps) {
  const [selectedClientUid, setSelectedClientUid] = useState<string>(client?.uid || '');
  const [name, setName] = useState('');
  const [brandLogoUrl, setBrandLogoUrl] = useState('');
  const [brandPrimaryColor, setBrandPrimaryColor] = useState('#18181B');
  const [brandSecondaryColor, setBrandSecondaryColor] = useState('#5B21B6');
  const [brandFont, setBrandFont] = useState<BrandFontId>('geist');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const activeClient =
    client || eligibleClients.find((c) => c.uid === selectedClientUid) || null;

  useEffect(() => {
    if (!open) return;
    if (platform) {
      setSelectedClientUid(client?.uid || '');
      setName(platform.name || '');
      setBrandLogoUrl(platform.brandLogoUrl || '');
      setBrandPrimaryColor(platform.brandPrimaryColor || '#18181B');
      setBrandSecondaryColor(platform.brandSecondaryColor || '#5B21B6');
      setBrandFont(getBrandFontOption(platform.brandFont).id);
    } else {
      const initialClient = client || eligibleClients[0] || null;
      setSelectedClientUid(initialClient?.uid || '');
      setName(initialClient ? `${initialClient.displayName} Properties` : '');
      setBrandLogoUrl('');
      setBrandPrimaryColor('#18181B');
      setBrandSecondaryColor('#5B21B6');
      setBrandFont('plus-jakarta');
    }
  }, [open, platform, client, eligibleClients]);

  // Dynamically load preview Google Font inside the Super Admin modal so you see the exact font live.
  useEffect(() => {
    if (!open) return;
    const option = getBrandFontOption(brandFont);
    if (!option.googleFontsUrl) return;
    const id = `wl-preview-font-${option.id}`;
    if (document.getElementById(id)) return;
    const link = document.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    link.href = option.googleFontsUrl;
    document.head.appendChild(link);
  }, [open, brandFont]);

  const primaryError =
    brandPrimaryColor.trim() && !HEX_COLOR_RE.test(brandPrimaryColor.trim())
      ? 'Use a valid hex code like #1E3A8A.'
      : '';
  const secondaryError =
    brandSecondaryColor.trim() && !HEX_COLOR_RE.test(brandSecondaryColor.trim())
      ? 'Use a valid hex code like #0284C7.'
      : '';

  const handleUploadLogo = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setUploading(true);
    try {
      const scopeKey = platform?.id || activeClient?.uid || 'whitelabel';
      const { url } = await uploadFile(file, file.name, `platforms/${scopeKey}`);
      setBrandLogoUrl(url);
      toast.success('Brand logo uploaded.');
    } catch (err: any) {
      toast.error(err?.message || 'Could not upload logo.');
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async () => {
    if (!name.trim()) {
      toast.error('Enter a brand or workspace name.');
      return;
    }
    if (primaryError || secondaryError) return;
    if (!platform && !activeClient) {
      toast.error('Select a client account to whitelabel.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        brandLogoUrl: brandLogoUrl.trim() || null,
        brandPrimaryColor: brandPrimaryColor.trim() || null,
        brandSecondaryColor: brandSecondaryColor.trim() || null,
        brandFont,
      };
      const result = platform
        ? await updatePlatformBranding(platform.id, payload)
        : await whitelabelClientUser(activeClient!.uid, payload);

      toast.success(`Whitelabel branding saved for ${result.platform.name}.`);
      onSaved(result.platform as WhitelabelTargetPlatform, activeClient?.uid);
      onOpenChange(false);
    } catch (err: any) {
      toast.error(err?.message || 'Could not save whitelabel branding.');
    } finally {
      setSaving(false);
    }
  };

  const selectedFontOption = getBrandFontOption(brandFont);
  const previewPrimary = HEX_COLOR_RE.test(brandPrimaryColor.trim()) ? brandPrimaryColor.trim() : '#5B21B6';
  const previewSecondary = HEX_COLOR_RE.test(brandSecondaryColor.trim()) ? brandSecondaryColor.trim() : '#7C3AED';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Palette className="h-5 w-5 text-violet-700" />
            {platform ? `Whitelabel · ${platform.name}` : 'Whitelabel client workspace'}
          </DialogTitle>
          <DialogDescription>
            Super Admin only. Configure this client&apos;s custom workspace name, logo, colors, and typography. Clients and their teams see this branding automatically upon sign-in.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 py-1">
          {/* Client picker when creating new whitelabel from Platforms tab */}
          {!platform && !client && (
            <div className="space-y-1.5">
              <Label htmlFor="wl-client-select">Client account (Landlord or Property Manager)</Label>
              <select
                id="wl-client-select"
                value={selectedClientUid}
                onChange={(e) => {
                  const uid = e.target.value;
                  setSelectedClientUid(uid);
                  const found = eligibleClients.find((c) => c.uid === uid);
                  if (found) setName(`${found.displayName} Properties`);
                }}
                className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm text-zinc-950 outline-none focus:border-zinc-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
              >
                {eligibleClients.length === 0 ? (
                  <option value="">No eligible client accounts found</option>
                ) : (
                  eligibleClients.map((c) => (
                    <option key={c.uid} value={c.uid}>
                      {c.displayName} ({c.email}) · {c.role === 'admin' ? 'Property Manager' : 'Landlord'}
                    </option>
                  ))
                )}
              </select>
            </div>
          )}

          {client && !platform && (
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
              Whitelabeling <strong className="text-zinc-950 dark:text-white">{client.displayName}</strong> ({client.email})
            </div>
          )}

          {/* Brand Name & Logo */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="wl-brand-name">Brand / Company name *</Label>
              <Input
                id="wl-brand-name"
                value={name}
                maxLength={120}
                placeholder="e.g. Kilimani Estates Ltd"
                onChange={(e) => setName(e.target.value)}
                className="h-10"
              />
            </div>

            <div className="space-y-1.5">
              <Label>Brand logo</Label>
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800">
                  {uploading ? (
                    <Loader2 className="h-4 w-4 animate-spin text-violet-600" />
                  ) : brandLogoUrl ? (
                    <img src={resolveMediaUrl(brandLogoUrl)} alt="" className="h-full w-full object-contain p-1" />
                  ) : (
                    <Camera className="h-4 w-4 text-zinc-400" />
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <PhotoCaptureControl
                    defaultFacingMode="environment"
                    uploading={uploading}
                    uploadLabel="Upload logo"
                    captureLabel="Camera"
                    onFiles={handleUploadLogo}
                  />
                  {brandLogoUrl && (
                    <button
                      type="button"
                      onClick={() => setBrandLogoUrl('')}
                      className="text-xs font-medium text-rose-600 hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Colors + Quick Presets */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>Brand colors</Label>
              <div className="flex flex-wrap gap-1.5">
                {COLOR_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setBrandPrimaryColor(preset.primary);
                      setBrandSecondaryColor(preset.secondary);
                    }}
                    title={preset.label}
                    className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-zinc-700 transition hover:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                  >
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: preset.primary }} />
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: preset.secondary }} />
                    <span>{preset.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="wl-primary-color" className="text-xs text-zinc-500">Primary color</Label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    aria-label="Primary color picker"
                    value={HEX_COLOR_RE.test(brandPrimaryColor) ? brandPrimaryColor : '#18181B'}
                    onChange={(e) => setBrandPrimaryColor(e.target.value)}
                    className="h-10 w-11 shrink-0 cursor-pointer rounded-xl border border-zinc-200 p-1 dark:border-zinc-700"
                  />
                  <Input
                    id="wl-primary-color"
                    value={brandPrimaryColor}
                    onChange={(e) => setBrandPrimaryColor(e.target.value)}
                    placeholder="#18181B"
                    className="h-10 font-mono text-xs"
                  />
                </div>
                {primaryError && <p className="text-[11px] text-rose-600">{primaryError}</p>}
              </div>

              <div className="space-y-1">
                <Label htmlFor="wl-secondary-color" className="text-xs text-zinc-500">Secondary / accent color</Label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    aria-label="Secondary color picker"
                    value={HEX_COLOR_RE.test(brandSecondaryColor) ? brandSecondaryColor : '#5B21B6'}
                    onChange={(e) => setBrandSecondaryColor(e.target.value)}
                    className="h-10 w-11 shrink-0 cursor-pointer rounded-xl border border-zinc-200 p-1 dark:border-zinc-700"
                  />
                  <Input
                    id="wl-secondary-color"
                    value={brandSecondaryColor}
                    onChange={(e) => setBrandSecondaryColor(e.target.value)}
                    placeholder="#5B21B6"
                    className="h-10 font-mono text-xs"
                  />
                </div>
                {secondaryError && <p className="text-[11px] text-rose-600">{secondaryError}</p>}
              </div>
            </div>
          </div>

          {/* Custom Font Picker */}
          <div className="space-y-2">
            <Label className="flex items-center gap-1.5">
              <Type className="h-3.5 w-3.5 text-zinc-500" />
              Custom font family
            </Label>
            <div className="grid max-h-52 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
              {BRAND_FONTS.map((font) => {
                const selected = brandFont === font.id;
                return (
                  <button
                    key={font.id}
                    type="button"
                    onClick={() => setBrandFont(font.id)}
                    className={`flex items-start justify-between gap-2 rounded-xl border p-3 text-left transition ${
                      selected
                        ? 'border-zinc-950 bg-zinc-950/[0.04] ring-1 ring-zinc-950 dark:border-white dark:bg-white/[0.06] dark:ring-white'
                        : 'border-zinc-200 hover:border-zinc-400 dark:border-zinc-800'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-zinc-950 dark:text-white" style={{ fontFamily: font.headingFamily }}>
                        {font.label}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-zinc-500" style={{ fontFamily: font.bodyFamily }}>
                        {font.sampleText}
                      </p>
                    </div>
                    {selected && <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-950 dark:text-white" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Live Workspace Preview */}
          <div className="rounded-2xl border border-zinc-200 bg-zinc-50/80 p-4 dark:border-zinc-800 dark:bg-zinc-900/60">
            <p className="mb-2.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              <Sparkles className="h-3 w-3" /> Live workspace preview
            </p>
            <div
              className="rounded-xl border border-zinc-200 bg-white p-4 shadow-2xs dark:border-zinc-800 dark:bg-zinc-950"
              style={{ fontFamily: selectedFontOption.bodyFamily }}
            >
              <div className="flex items-center justify-between gap-3 border-b border-zinc-100 pb-3 dark:border-zinc-800">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50">
                    {brandLogoUrl ? (
                      <img src={resolveMediaUrl(brandLogoUrl)} alt="" className="h-full w-full object-contain p-0.5" />
                    ) : (
                      <span className="text-xs font-bold" style={{ color: previewPrimary }}>
                        {(name || 'M').charAt(0).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <span
                    className="text-base font-bold tracking-tight text-zinc-950 dark:text-white"
                    style={{ fontFamily: selectedFontOption.headingFamily }}
                  >
                    {name || 'Client Workspace'}
                  </span>
                </div>
                <span
                  className="rounded-lg px-3 py-1 text-xs font-semibold text-white"
                  style={{ backgroundColor: previewPrimary }}
                >
                  Primary button
                </span>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-zinc-600 dark:text-zinc-300">
                  Rent collection, tenants &amp; receipts styled with{' '}
                  <strong style={{ color: previewSecondary }}>{selectedFontOption.label}</strong>.
                </span>
                <span
                  className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-white"
                  style={{ backgroundColor: previewSecondary }}
                >
                  Accent badge
                </span>
              </div>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="button"
            onClick={handleSave}
            disabled={saving || uploading || Boolean(primaryError || secondaryError)}
          >
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Save whitelabel branding
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
