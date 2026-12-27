import {cert, getApps, initializeApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
import {firebaseConfig} from '../client/auth-config.js';

// The admin credential is server-only. Never put it in a client bundle.
export function adminServices() {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT) return null;
  const key = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  if (key.project_id !== firebaseConfig.projectId || !key.client_email || !key.private_key)
    throw new Error('Invalid Firebase service account configuration');
  const app = getApps().find(a => a.name === 'win-at-chess-admin') ||
    initializeApp({credential: cert(key), projectId: key.project_id}, 'win-at-chess-admin');
  return {auth: getAuth(app), db: getFirestore(app)};
}
