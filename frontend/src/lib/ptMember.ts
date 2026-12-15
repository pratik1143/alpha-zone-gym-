/** True when a member has, or has had, a personal training package. */
export const isPtMember = (member: any): boolean => {
  const planName = String(member?.packageName || member?.plan || '').toLowerCase();
  const hasPtPlan = /\bpt\b|personal\s*training/.test(planName);
  const hasPtObject = (value: any) => value && typeof value === 'object' && value.enabled !== false;
  return member?.isPt === true
    || hasPtObject(member?.ptMembership)
    || hasPtObject(member?.pt)
    || member?.ptBilling?.enabled === true
    || (Array.isArray(member?.ptHistory) && member.ptHistory.length > 0)
    || hasPtPlan;
};

/** The day the PT package ends (YYYY-MM-DD), if the member has one. */
export const ptExpiryOf = (member: any): string => {
  const value = member?.ptExpiryDate || member?.ptMembership?.expiryDate || member?.pt?.expiryDate || '';
  return String(value).slice(0, 10);
};
