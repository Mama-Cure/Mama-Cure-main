// Uploads meal-foods.json to the Firestore "foods" collection. Safe to run again.
// Needs: npm i --no-save firebase-admin, and GOOGLE_APPLICATION_CREDENTIALS set to a
// service account key for pp-care. Keep that key file out of this public repo.
import { readFileSync } from 'node:fs';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

initializeApp({ projectId: 'pp-care' });
const db = getFirestore();
const entries = Object.entries(JSON.parse(readFileSync(new URL('./meal-foods.json', import.meta.url))));

for (let i = 0; i < entries.length; i += 400) {
  const batch = db.batch();
  // merge leaves an "active: false" set during review untouched
  for (const [id, { active, ...food }] of entries.slice(i, i + 400)) {
    batch.set(db.collection('foods').doc(id), food, { merge: true });
  }
  await batch.commit();
}
console.log(`Uploaded ${entries.length} foods`);
