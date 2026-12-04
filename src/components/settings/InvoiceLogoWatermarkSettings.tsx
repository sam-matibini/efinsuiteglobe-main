import { Droplets } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Slider } from '@/components/ui/slider';
import { useLogoWithoutBackground } from '@/hooks/useLogoWithoutBackground';

interface InvoiceLogoWatermarkSettingsProps {
  enabled: boolean;
  opacity: number;
  size: number;
  /** Logo the watermark will use (invoice logo, else the company logo). */
  logoUrl: string | null;
  onEnabledChange: (enabled: boolean) => void;
  onOpacityChange: (opacity: number) => void;
  onSizeChange: (size: number) => void;
}

/**
 * Settings for the company-logo watermark printed behind invoice content.
 * Includes a small live preview of an A4 page.
 */
export function InvoiceLogoWatermarkSettings({
  enabled,
  opacity,
  size,
  logoUrl,
  onEnabledChange,
  onOpacityChange,
  onSizeChange,
}: InvoiceLogoWatermarkSettingsProps) {
  const cleanLogo = useLogoWithoutBackground(logoUrl);
  return (
    <div className="rounded-lg border p-4 space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="font-medium text-foreground text-sm flex items-center gap-2">
            <Droplets className="w-4 h-4" />
            Logo Watermark
          </p>
          <p className="text-xs text-muted-foreground">
            Print your company logo large and faint in the centre of every invoice page — on screen, in PDFs and in
            shared copies. A solid background behind the logo is removed automatically.
          </p>
        </div>
        <Switch
          checked={enabled}
          onCheckedChange={onEnabledChange}
          disabled={!logoUrl}
          aria-label="Logo watermark"
        />
      </div>

      {!logoUrl && (
        <p className="text-xs text-amber-600">Upload an invoice logo (or a company logo) to use the watermark.</p>
      )}

      {enabled && logoUrl && (
        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-6 items-center">
          <div className="space-y-5">
            <div className="space-y-2">
              <div className="flex justify-between">
                <Label>Visibility</Label>
                <span className="text-xs text-muted-foreground tabular-nums">{opacity}%</span>
              </div>
              <Slider
                min={2}
                max={30}
                step={1}
                value={[opacity]}
                onValueChange={([v]) => onOpacityChange(v)}
                aria-label="Watermark visibility"
              />
              <p className="text-xs text-muted-foreground">6–12% stays clearly visible without competing with the figures.</p>
            </div>
            <div className="space-y-2">
              <div className="flex justify-between">
                <Label>Size</Label>
                <span className="text-xs text-muted-foreground tabular-nums">{size}% of page width</span>
              </div>
              <Slider
                min={30}
                max={100}
                step={5}
                value={[size]}
                onValueChange={([v]) => onSizeChange(v)}
                aria-label="Watermark size"
              />
            </div>
          </div>

          {/* Mini A4 preview */}
          <div
            className="relative mx-auto bg-white border shadow-sm rounded-sm overflow-hidden"
            style={{ width: 150, height: 212 }}
            aria-label="Watermark preview"
          >
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <img
                src={cleanLogo || logoUrl}
                alt=""
                className="object-contain"
                style={{ width: `${size}%`, maxHeight: '70%', opacity: opacity / 100 }}
              />
            </div>
            <div className="relative p-3 space-y-1.5">
              <div className="h-2.5 w-14 rounded bg-slate-800" />
              <div className="h-1.5 w-10 rounded bg-slate-300" />
              <div className="h-px bg-slate-200 my-2" />
              {Array.from({ length: 7 }).map((_, i) => (
                <div key={i} className="flex justify-between">
                  <div className="h-1.5 rounded bg-slate-300" style={{ width: `${45 + ((i * 13) % 30)}%` }} />
                  <div className="h-1.5 w-6 rounded bg-slate-300" />
                </div>
              ))}
              <div className="h-px bg-slate-200 my-2" />
              <div className="flex justify-end">
                <div className="h-3 w-16 rounded bg-slate-200" />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
