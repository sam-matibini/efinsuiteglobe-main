import { useState, useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Loader2 } from 'lucide-react';
import { useCustomers, Customer } from '@/hooks/useCustomers';
import { AllCurrenciesSelect } from '@/components/banking/CountryCurrencySelects';
import { CustomerLocationFields } from '@/components/customers/CustomerLocationFields';
import { useCurrentOrganization } from '@/hooks/useOrganization';
import { countryForCurrency, customerCountryCode, customerJurisdictionCode, customerLocale } from '@/lib/customers/customerLocale';

interface EditCustomerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  customer: Customer | null;
}

export function EditCustomerDialog({ open, onOpenChange, customer }: EditCustomerDialogProps) {
  const { updateCustomer } = useCustomers();
  const { organization } = useCurrentOrganization();
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    phone: '',
    address_line1: '',
    address_line2: '',
    city: '',
    province: '',
    postal_code: '',
    country: 'CA',
    tax_number: '',
    default_currency: '',
    notes: '',
  });

  useEffect(() => {
    if (customer) {
      setFormData({
        name: customer.name || '',
        email: customer.email || '',
        phone: customer.phone || '',
        address_line1: customer.address_line1 || '',
        address_line2: customer.address_line2 || '',
        city: customer.city || '',
        // Country and state as codes from the app's country settings; blank → the company's country.
        province: customerJurisdictionCode(customer.province, customerCountryCode(customer.country, organization?.country)),
        postal_code: customer.postal_code || '',
        country: customerCountryCode(customer.country, organization?.country),
        tax_number: customer.tax_number || '',
        default_currency: customer.default_currency || '',
        notes: customer.notes || '',
      });
    }
  }, [customer, organization?.country]);

  const locale = customerLocale(formData.country);
  const currencyCountry = countryForCurrency(formData.default_currency, formData.country);
  /** New country: state cleared; currency follows the country unless one was chosen on purpose. */
  const changeCountry = (country: string) => {
    setFormData((prev) => {
      const prevCurrency = customerLocale(prev.country).currency;
      const followCountry = !prev.default_currency || prev.default_currency === prevCurrency;
      return { ...prev, country, province: '', default_currency: followCountry ? customerLocale(country).currency : prev.default_currency };
    });
  };

  const handleChange = (field: string, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const handleSubmit = async () => {
    if (!customer || !formData.name.trim()) return;

    try {
      await updateCustomer.mutateAsync({
        id: customer.id,
        name: formData.name.trim(),
        email: formData.email.trim() || null,
        phone: formData.phone.trim() || null,
        address_line1: formData.address_line1.trim() || null,
        address_line2: formData.address_line2.trim() || null,
        city: formData.city.trim() || null,
        province: formData.province || null,
        postal_code: formData.postal_code.trim() || null,
        country: formData.country || null,
        tax_number: formData.tax_number.trim() || null,
        default_currency: formData.default_currency || null,
        notes: formData.notes.trim() || null,
      });
      onOpenChange(false);
    } catch {
      // handled by mutation
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Customer</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <Label htmlFor="edit-name">Name *</Label>
            <Input
              id="edit-name"
              value={formData.name}
              onChange={(e) => handleChange('name', e.target.value)}
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="edit-email">Email</Label>
              <Input
                id="edit-email"
                type="email"
                value={formData.email}
                onChange={(e) => handleChange('email', e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-phone">Phone</Label>
              <Input
                id="edit-phone"
                value={formData.phone}
                onChange={(e) => handleChange('phone', e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="edit-address1">Street Address</Label>
            <Input
              id="edit-address1"
              value={formData.address_line1}
              onChange={(e) => handleChange('address_line1', e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="edit-address2">Address Line 2</Label>
            <Input
              id="edit-address2"
              value={formData.address_line2}
              onChange={(e) => handleChange('address_line2', e.target.value)}
            />
          </div>

          <CustomerLocationFields
            idPrefix="edit"
            value={{ country: formData.country, province: formData.province, city: formData.city, postalCode: formData.postal_code }}
            onChange={(patch) => {
              if (patch.country !== undefined) changeCountry(patch.country);
              else setFormData((prev) => ({
                ...prev,
                ...(patch.province !== undefined ? { province: patch.province } : {}),
                ...(patch.city !== undefined ? { city: patch.city } : {}),
                ...(patch.postalCode !== undefined ? { postal_code: patch.postalCode } : {}),
              }));
            }}
          />
          {currencyCountry && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs">
              <span>
                The currency is {formData.default_currency} ({currencyCountry.name}), but the country is {locale.name}.
              </span>
              <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => changeCountry(currencyCountry.code)}>
                Change to {currencyCountry.name}
              </Button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="edit-tax">{locale.taxNumberLabel}</Label>
              <Input
                id="edit-tax"
                placeholder={locale.taxNumberPlaceholder}
                value={formData.tax_number}
                onChange={(e) => handleChange('tax_number', e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="edit-currency">Default Currency</Label>
              <AllCurrenciesSelect
                id="edit-currency"
                value={formData.default_currency}
                onChange={(v) => handleChange('default_currency', v)}
                primaryCountryCode={formData.country}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="edit-notes">Notes</Label>
            <Textarea
              id="edit-notes"
              value={formData.notes}
              onChange={(e) => handleChange('notes', e.target.value)}
              rows={3}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            onClick={handleSubmit}
            disabled={!formData.name.trim() || updateCustomer.isPending}
            className="bg-accent hover:bg-accent/90"
          >
            {updateCustomer.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Save Changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
