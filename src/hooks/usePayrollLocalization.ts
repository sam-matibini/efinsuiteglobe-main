import { useMemo } from 'react';
import { useCurrentOrganization } from './useOrganization';
import { getPayrollLocalization } from '@/data/payrollLocalization';
import { resolveCountryCode } from '@/lib/payroll/countryCode';

export function usePayrollLocalization() {
  const { organization } = useCurrentOrganization();

  const countryCode = useMemo(() => resolveCountryCode(organization?.country), [organization?.country]);

  const payrollConfig = useMemo(() => getPayrollLocalization(countryCode), [countryCode]);

  return {
    countryCode,
    payrollConfig,
    sidebarLabels: payrollConfig.sidebarLabels,
    taxSlipsLabel: payrollConfig.sidebarLabels.taxSlips,
    separationDocLabel: payrollConfig.sidebarLabels.separationDoc,
    remittancesLabel: payrollConfig.sidebarLabels.remittances,
  };
}
