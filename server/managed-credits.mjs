import {adminServices} from './firebase-admin.mjs';

export const DEFAULT_SETTINGS = Object.freeze({
  model: 'google/gemini-helium', thinking: 'minimal', defaultCredits: 3, instructions: ''
});
export function validateSettings(value) {
  if (!value || typeof value.model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{1,199}$/.test(value.model) ||
      !['minimal','low','medium','high'].includes(value.thinking) ||
      !Number.isInteger(value.defaultCredits) || value.defaultCredits < 0 || value.defaultCredits > 1000000 ||
      typeof value.instructions !== 'string' || value.instructions.length > 3000) throw new Error('Invalid AI settings');
  return {model:value.model, thinking:value.thinking, defaultCredits:value.defaultCredits, instructions:value.instructions.trim()};
}
export function settingsFrom(data = {}) {
  return validateSettings({...DEFAULT_SETTINGS, model:process.env.OPENROUTER_MODEL || DEFAULT_SETTINGS.model, ...data});
}
export function balanceFrom(data, legacy, settings) {
  const remaining = data?.remaining ?? legacy?.remaining ?? settings.defaultCredits;
  if (!Number.isSafeInteger(remaining) || remaining < 0 || remaining > 1000000) throw new Error('Invalid credit balance');
  const requests = data?.requests ?? (legacy ? Math.max(0, 3 - (legacy.remaining ?? 3)) : 0);
  return {remaining, unlimited:data?.unlimited === true, requests:Number.isSafeInteger(requests) && requests >= 0 ? requests : 0};
}
export async function readSettings(db) {
  const snapshot = await db.doc('appSettings/coach').get();
  return settingsFrom(snapshot.data());
}
export async function managedBalance(db, uid) {
  const [current, legacy, settings] = await Promise.all([
    db.doc('managedCredits/'+uid).get(), db.doc('freeCredits/'+uid).get(), readSettings(db)
  ]);
  return {...balanceFrom(current.data(), legacy.data(), settings), total:settings.defaultCredits};
}
// All debits and usage counters are committed together across function instances.
export async function reserveManagedCredit(db, uid) {
  const current = db.doc('managedCredits/'+uid), legacy = db.doc('freeCredits/'+uid);
  const config = db.doc('appSettings/coach'), stats = db.doc('adminStats/usage');
  return db.runTransaction(async tx => {
    const [c, l, s, u] = await tx.getAll(current, legacy, config, stats);
    const settings = settingsFrom(s.data());
    const balance = balanceFrom(c.data(), l.data(), settings);
    if (!balance.unlimited && balance.remaining === 0) return {...balance, used:false, settings};
    const next = {...balance, remaining:balance.unlimited ? balance.remaining : balance.remaining-1, requests:balance.requests+1};
    const count = u.data()?.requests ?? 0;
    tx.set(current, next);
    tx.set(stats, {requests:(Number.isSafeInteger(count) && count >= 0 ? count : 0)+1}, {merge:true});
    return {...next, used:true, settings};
  });
}
export function managedServices() { return adminServices(); }
