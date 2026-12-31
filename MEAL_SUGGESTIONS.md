# Meal suggestions (/meal-suggestions)

Gemini turns the typed request into filters. The app then picks 2 Indian and 1 global dish from
the Firestore `foods` collection. Rejected dishes are saved in `users/{uid}/meal_rejections`.

## One-time setup
1. Upload the foods (do not commit the service account key):

       npm i --no-save firebase-admin
       GOOGLE_APPLICATION_CREDENTIALS=/path/outside/repo/key.json node scripts/seed-meal-foods.mjs

2. In Firebase console > Firestore > Rules, ADD these inside `match /databases/{database}/documents`.
   Keep your existing rules.

       match /foods/{id} {
         allow read: if request.auth != null;
         allow write: if false;
       }
       match /users/{uid}/meal_rejections/{id} {
         allow read, write: if request.auth != null && request.auth.uid == uid;
       }

3. The existing `VITE_GEMINI_API_KEY` is used. Nothing new to deploy besides the app.

## Notes
- Data: Indian Nutrient Databank and USDA SR28. Not reviewed by a dietitian.
- Set `active: false` on a food document to hide it.
- Allergies are not filtered; the user sees a warning and rejects dishes.
