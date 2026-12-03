/**
 * Country, state/province, city and postal code for a customer. The country list is
 * every country in the app's settings (searchable, scrollable, with its currency);
 * the state list and labels follow the chosen country.
 */
import { CountrySelect } from '@/components/banking/CountryCurrencySelects';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { customerLocale } from '@/lib/customers/customerLocale';

export interface CustomerLocationValue {
  country: string;
  province: string;
  city: string;
  postalCode: string;
}

interface Props {
  value: CustomerLocationValue;
  onChange: (patch: Partial<CustomerLocationValue>) => void;
  idPrefix?: string;
}

export function CustomerLocationFields({ value, onChange, idPrefix = 'customer' }: Props) {
  const loc = customerLocale(value.country);
  const known = loc.jurisdictions.some((j) => j.code === value.province);
  return (
    <>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-country`}>Country</Label>
          <CountrySelect
            id={`${idPrefix}-country`}
            value={value.country}
            onChange={(code) => onChange({ country: code, province: '' })}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-province`}>{loc.jurisdictionLabel}</Label>
          {loc.jurisdictions.length > 0 ? (
            <Select value={value.province} onValueChange={(v) => onChange({ province: v })}>
              <SelectTrigger id={`${idPrefix}-province`}>
                <SelectValue placeholder={`Select ${loc.jurisdictionLabel.toLowerCase()}`} />
              </SelectTrigger>
              <SelectContent className="max-h-[300px]">
                {!known && value.province && (
                  <SelectItem value={value.province}>{value.province} (not in {loc.name} list)</SelectItem>
                )}
                {loc.jurisdictions.map((j) => (
                  <SelectItem key={j.code} value={j.code}>{j.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Input
              id={`${idPrefix}-province`}
              value={value.province}
              onChange={(e) => onChange({ province: e.target.value })}
              placeholder={loc.jurisdictionLabel}
              maxLength={50}
            />
          )}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-city`}>City</Label>
          <Input id={`${idPrefix}-city`} placeholder="City" value={value.city} onChange={(e) => onChange({ city: e.target.value })} maxLength={50} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-postal`}>{loc.postalCodeLabel}</Label>
          <Input
            id={`${idPrefix}-postal`}
            placeholder={loc.postalCodePlaceholder}
            value={value.postalCode}
            onChange={(e) => onChange({ postalCode: e.target.value.toUpperCase() })}
            maxLength={12}
          />
        </div>
      </div>
    </>
  );
}
