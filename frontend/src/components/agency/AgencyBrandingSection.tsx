import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { Building2, Check, Loader2, Lock, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { HEX_COLOR_RE } from '../../../../shared/whitelabel';
import { getPlatformBranding, updateAgencyBranding, uploadFile } from '../../lib/api';
import { resolveMediaUrl } from '../../lib/fileUrl';
import { applyWhitelabelTheme } from '../../lib/whitelabel';
import { AGENCY_CARD } from './AgencyParts';
import { agencyKeys, useAgencyBranding } from './agencyQueries';

const PRESETS = ['#5B21B6', '#1E3A8A', '#0F766E', '#15803D', '#B45309', '#BE123C', '#18181B'];

/**
 * Self-serve branding for agencies: name, logo and main colour. Landlords and tenants the
 * agency manages see the same brand. Used in Settings and as the agency's Branding page.
 */
export default function AgencyBrandingSection({ uid }: { uid: string }) {
  const queryClient = useQueryClient();
  const { data, isPending, error } = useAgencyBranding(uid);
  const [name, setName] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [color, setColor] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!data) return;
    setName(data.brand?.name || data.defaultName);
    setLogoUrl(data.brand?.brandLogoUrl || '');
    setColor(data.brand?.brandPrimaryColor || '');
  }, [data]);

  const readOnly = data?.access === 'forbidden';
  const colorError = color.trim() && !HEX_COLOR_RE.test(color.trim()) ? 'Use a hex code like #1E3A8A.' : '';
  const preview = HEX_COLOR_RE.test(color.trim()) ? color.trim() : '#5B21B6';

  const onLogo = async (file?: File) => {
    if (!file) return;
    setUploading(true);
    try {
      const { url } = await uploadFile(file, file.name, 'branding');
      setLogoUrl(url);
    } catch (err) {
      toast.error((err as Error).message || 'Could not upload the logo.');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const save = async () => {
    if (!name.trim()) {
      toast.error('Enter your agency name.');
      return;
    }
    if (colorError) return;
    setSaving(true);
    try {
      const res = await updateAgencyBranding({ name: name.trim(), brandLogoUrl: logoUrl || null, brandPrimaryColor: color.trim() || null });
      // Apply the new look straight away (keeping any font set by MyBoma), then refresh the
      // session so a newly created brand platform is picked up everywhere.
      const full = await getPlatformBranding(res.platformId).catch(() => null);
      applyWhitelabelTheme(full ?? { ...res.brand });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: agencyKeys.all }),
        queryClient.invalidateQueries({ queryKey: ['session'] }),
      ]);
      window.dispatchEvent(new Event('myboma:branding-updated'));
      toast.success('Branding saved.');
    } catch (err) {
      toast.error((err as Error).message || 'Could not save branding.');
    } finally {
      setSaving(false);
    }
  };

  if (isPending) return <div className={cn(AGENCY_CARD, 'h-56 animate-pulse bg-zinc-50 dark:bg-white/[0.03]')} />;
  if (error) {
    return <p className={cn(AGENCY_CARD, 'p-6 text-center text-sm text-zinc-600 dark:text-slate-300')}>{(error as Error).message}</p>;
  }

  return (
    <div className={cn(AGENCY_CARD, 'overflow-hidden')}>
      <div className="border-b border-zinc-100 px-4 py-3.5 dark:border-white/[0.06] sm:px-5">
        <h2 className="text-sm font-semibold text-zinc-950 dark:text-white">Your brand</h2>
        <p className="mt-0.5 text-xs text-zinc-500 dark:text-slate-400">
          Your landlords and tenants see this name, logo and colour. It also goes on owner statements.
        </p>
      </div>

      {readOnly && (
        <div className="mx-4 mt-4 flex items-start gap-2 rounded-xl bg-zinc-50 p-3 text-xs text-zinc-600 dark:bg-white/[0.04] dark:text-slate-300 sm:mx-5">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Your workspace brand is set by your platform owner, so it can't be changed here.
        </div>
      )}

      <div className="grid gap-5 p-4 sm:p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]">
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="agency-brand-name">Agency name</Label>
            <Input id="agency-brand-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} disabled={readOnly} />
          </div>

          <div className="space-y-1.5">
            <Label>Logo</Label>
            <div className="flex items-center gap-3">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50 dark:border-white/[0.1] dark:bg-white/[0.04]">
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin text-violet-600" />
                ) : logoUrl ? (
                  <img src={resolveMediaUrl(logoUrl)} alt="" className="h-full w-full object-contain p-1" />
                ) : (
                  <Building2 className="h-5 w-5 text-zinc-400" />
                )}
              </span>
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => onLogo(e.target.files?.[0])} />
              <Button type="button" variant="outline" size="sm" disabled={readOnly || uploading} onClick={() => fileRef.current?.click()}>
                <Upload />
                {logoUrl ? 'Change' : 'Upload'}
              </Button>
              {logoUrl && !readOnly && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setLogoUrl('')}>
                  Remove
                </Button>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="agency-brand-color">Main colour</Label>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={readOnly}
                  onClick={() => setColor(preset)}
                  aria-label={`Use ${preset}`}
                  className="flex h-8 w-8 items-center justify-center rounded-full ring-offset-2 transition hover:scale-105 disabled:opacity-50 dark:ring-offset-[#181922]"
                  style={{ backgroundColor: preset, boxShadow: color.toLowerCase() === preset.toLowerCase() ? `0 0 0 2px ${preset}` : undefined }}
                >
                  {color.toLowerCase() === preset.toLowerCase() && <Check className="h-4 w-4 text-white" />}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label="Pick a colour"
                value={HEX_COLOR_RE.test(color) && color.length === 7 ? color : '#5B21B6'}
                onChange={(e) => setColor(e.target.value)}
                disabled={readOnly}
                className="h-9 w-10 shrink-0 cursor-pointer rounded-lg border border-zinc-200 p-1 dark:border-white/[0.1]"
              />
              <Input
                id="agency-brand-color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                placeholder="#5B21B6"
                className="h-9 max-w-40 font-mono text-xs"
                disabled={readOnly}
              />
            </div>
            {colorError && <p className="text-[11px] text-red-600">{colorError}</p>}
          </div>
        </div>

        {/* Preview */}
        <div className="space-y-2">
          <p className="text-xs font-medium text-zinc-500 dark:text-slate-400">Preview</p>
          <div className="overflow-hidden rounded-xl border border-zinc-200/80 dark:border-white/[0.08]">
            <div className="h-1.5" style={{ backgroundColor: preview }} />
            <div className="flex items-center gap-2.5 p-3">
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg text-sm font-semibold text-white"
                style={logoUrl ? undefined : { backgroundColor: preview }}
              >
                {logoUrl ? <img src={resolveMediaUrl(logoUrl)} alt="" className="h-full w-full object-contain" /> : (name.trim().charAt(0) || 'A').toUpperCase()}
              </span>
              <span className="min-w-0 truncate text-sm font-semibold text-zinc-950 dark:text-white">{name || 'Your agency'}</span>
            </div>
            <div className="px-3 pb-3">
              <span className="inline-flex h-8 items-center rounded-lg px-3 text-xs font-semibold text-white" style={{ backgroundColor: preview }}>
                Pay rent
              </span>
            </div>
          </div>
        </div>
      </div>

      {!readOnly && (
        <div className="flex justify-end border-t border-zinc-100 px-4 py-3 dark:border-white/[0.06] sm:px-5">
          <Button onClick={save} disabled={saving || uploading || Boolean(colorError)} className="w-full sm:w-auto">
            {saving && <Loader2 className="animate-spin" />}
            Save branding
          </Button>
        </div>
      )}
    </div>
  );
}
