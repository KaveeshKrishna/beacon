# Firebase Cloud Messaging (Optional Push Wake-Ups)

Beacon works **without Firebase** out of the box using periodic WorkManager
fallback polling (`30` minutes on `balanced`/`high`, `60` minutes on `low`, `2`
minutes while Lost Mode's foreground service is active).

Adding **Firebase Cloud Messaging (FCM)** on Firebase's free **Spark** plan
allows dashboard commands (`LOST_MODE_ON`, `RING`, `LOCATE_NOW`, `LOCK_DEVICE`,
`MESSAGE`, `CAPTURE_PHOTO`) to wake paired phones in **under 2 seconds** while
cutting background HTTP polling down to a 12-hour safety check.

Beacon uses **FCM only** — no Firebase Analytics, Crashlytics, or Ad ID
permissions (`com.google.gms.permission.AD_ID` is explicitly stripped in
`AndroidManifest.xml`), and push data payloads contain **only** `{ type:
"command", commandId, commandType }` (zero coordinates or personal messages).

---

## 1. Create a free Firebase project

1. Open [console.firebase.google.com](https://console.firebase.google.com) and
   create a project on the **Spark (free)** plan (disable Google Analytics if
   prompted).
2. Add an **Android app** with exact package name **`dev.beacon.app`**.
3. Download **`google-services.json`**. Do **not** commit this file to Git
   (`.gitignore` already excludes it).

---

## 2. Configure the Android release workflow

In your GitHub repository -> **Settings -> Secrets and variables -> Actions ->
New repository secret**:

- `ANDROID_GOOGLE_SERVICES_JSON`: paste the full contents of `google-services.json`.

When `.github/workflows/release-android.yml` builds an APK, it detects this
secret, activates the Google Services plugin conditionally, and bundles the
Firebase sender configuration. Public forks or local builds without
`google-services.json` still compile and run cleanly with fallback polling.

---

## 3. Configure the Beacon server (`.env`)

1. In Firebase Console -> **Project settings -> Service accounts -> Generate
   new private key** (downloads a JSON file).
2. Extract three fields into your VPS `.env` (or Vercel Environment Variables):

   ```dotenv
   FCM_PROJECT_ID=your-firebase-project-id
   FCM_CLIENT_EMAIL=firebase-adminsdk-xxxx@your-project.iam.gserviceaccount.com
   FCM_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
   ```

3. Restart Beacon (`docker compose up -d` or `systemctl restart beacon`).

On Android `v0.2.0+` (when Google Play Services is available on the handset),
the **Device** card displays `Push wakeups: Active (FCM)` once the encrypted token
syncs. De-Googled devices automatically fall back to polling cleanly.
