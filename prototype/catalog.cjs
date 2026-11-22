const STATUSES = new Set(['pending', 'adopt', 'hold', 'drop']);
const GROUPS = new Set(['logic', 'language', 'code', 'observation', 'media']);

/** Phase 1 catalog validation only. Does not prove puzzle solvability. */
function validateCatalog(catalog) {
  const errors = [];
  if (!Array.isArray(catalog)) return ['catalog must be an array'];
  if (catalog.length !== 20) errors.push('catalog must contain 20 proposals');
  const seen = new Set();
  for (const item of catalog) {
    if (!item || typeof item !== 'object') { errors.push('entry must be an object'); continue; }
    if (!Number.isInteger(item.id) || item.id < 1 || item.id > 20) errors.push('id must be 1..20');
    if (seen.has(item.id)) errors.push('duplicate id');
    seen.add(item.id);
    if (typeof item.name !== 'string' || !item.name.trim()) errors.push('name required');
    if (!GROUPS.has(item.group)) errors.push('unknown group');
    if (!STATUSES.has(item.status)) errors.push('unknown status');
    if (typeof item.coreEligible !== 'boolean') errors.push('coreEligible must be boolean');
    if (item.id === 11 && item.coreEligible !== false) errors.push('type 11 is seasoning, not a core lock');
    if (item.status !== 'pending' && (typeof item.decisionNote !== 'string' || !item.decisionNote.trim())) errors.push('decision note required');
    for (const key of ['factInput', 'generationRule', 'uniquenessCheck']) {
      if (typeof item[key] !== 'string' || !item[key].trim()) errors.push(key + ' required');
    }
    if (!Array.isArray(item.hintLadder) || item.hintLadder.length !== 3 || item.hintLadder.some(h => typeof h !== 'string' || !h.trim())) errors.push('three hint levels required');
  }
  return errors;
}
function curationState(catalog) {
  const errors = validateCatalog(catalog);
  return { valid: errors.length === 0, errors, pending: Array.isArray(catalog) ? catalog.filter(x => x?.status === 'pending').map(x => x.id) : [], ready: errors.length === 0 && catalog.every(x => x.status !== 'pending') };
}
module.exports = { validateCatalog, curationState };
