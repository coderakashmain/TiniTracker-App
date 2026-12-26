/** Skips made by the system, not by a person. */
export const SYSTEM_SKIPS = ['pre_registration', 'date_revised', 'delivery_completed'];

const LABELS = {
  pre_registration:   'Scheduled before patient registration',
  date_revised:       'Schedule revised after an EDD change',
  delivery_completed: 'Pregnancy care completed with delivery',
  staff_decision:     'Staff decision',
};

export function formatSkipReason(reason) {
  if (!reason) return 'Staff decision';
  return LABELS[reason] || reason;
}
