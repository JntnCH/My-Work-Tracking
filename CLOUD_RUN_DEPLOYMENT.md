# Google Cloud Run Deployment

โปรเจกต์นี้ Deploy ไป Google Cloud Run ผ่าน GitHub Actions โดยใช้ **Service Account JSON** สำหรับยืนยันตัวตนกับ Google Cloud

Workflow: `.github/workflows/cloud-run-deploy.yml`

## วิธีสั่ง Deploy

Workflow ใช้ `workflow_dispatch` เท่านั้น ไม่มีการ Deploy อัตโนมัติเมื่อ Push หรือ Merge เข้า `main`

1. เปิด GitHub repository แล้วเลือก **Actions**
2. เลือก **Deploy to Cloud Run**
3. กด **Run workflow**
4. ตรวจสอบผล Build, Push, Deploy, Cloud Run Ready และ HTTP health check

## GitHub Variables

ตั้งค่าที่ **Settings → Secrets and variables → Actions → Variables**

| Variable | ความหมาย |
| --- | --- |
| `GCP_PROJECT_ID` | Google Cloud Project ID |
| `GCP_REGION` | Region เช่น `asia-southeast1` |
| `CLOUD_RUN_SERVICE` | ชื่อ Cloud Run service |
| `GAR_REPOSITORY` | ชื่อ Artifact Registry repository |
| `CLOUD_RUN_RUNTIME_SERVICE_ACCOUNT` | อีเมล Runtime Service Account |
| `VITE_SUPABASE_URL` | Supabase URL สำหรับ frontend |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase Publishable Key |
| `VITE_FIREBASE_APP_ID` | Firebase App ID |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase Auth Domain |
| `VITE_FIREBASE_MEASUREMENT_ID` | Firebase Measurement ID |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Firebase Messaging Sender ID |
| `VITE_FIREBASE_PROJECT_ID` | Firebase Project ID |
| `VITE_FIREBASE_STORAGE_BUCKET` | Firebase Storage Bucket |

## GitHub Secrets

ตั้งค่าที่ **Settings → Secrets and variables → Actions → Secrets**

| Secret | ความหมาย |
| --- | --- |
| `GCP_SERVICE_ACCOUNT_JSON` | JSON key ของ Deploy Service Account |
| `VITE_FIREBASE_API_KEY` | Firebase browser API key |
| `VITE_LINE_LIFF_ID` | LINE LIFF ID |

**ห้ามเปลี่ยนไปใช้ WIF ใน Workflow นี้** และห้าม commit JSON key หรือ secret จริงลง repository

## Google Secret Manager: Runtime Secrets

Workflow จะตรวจสอบว่ามี Secret และ `latest` version ก่อนเริ่ม Build/Deploy โดยต้องมีรายการต่อไปนี้:

- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `GOOGLE_SERVICE_ACCOUNT_JSON`

ตัวอย่างการสร้าง Secret (แทนค่า placeholder ในเครื่องของผู้ดูแลระบบเท่านั้น):

```bash
printf '%s' 'YOUR_VALUE' | gcloud secrets create SUPABASE_URL --data-file=-
printf '%s' 'YOUR_VALUE' | gcloud secrets create SUPABASE_PUBLISHABLE_KEY --data-file=-
printf '%s' 'YOUR_VALUE' | gcloud secrets create SUPABASE_SERVICE_ROLE_KEY --data-file=-
printf '%s' 'YOUR_SERVICE_ACCOUNT_JSON' | gcloud secrets create GOOGLE_SERVICE_ACCOUNT_JSON --data-file=-
```

หาก Secret มีอยู่แล้ว ให้เพิ่ม version ใหม่ด้วย `gcloud secrets versions add SECRET_NAME --data-file=FILE` แทนการสร้างซ้ำ

ให้ Runtime Service Account มีสิทธิ์อ่าน Secret Manager:

```bash
gcloud projects add-iam-policy-binding YOUR_PROJECT_ID \
  --member="serviceAccount:YOUR_RUNTIME_SERVICE_ACCOUNT" \
  --role="roles/secretmanager.secretAccessor"
```

Airtable เป็น optional integration หากต้องการใช้งาน ให้สร้าง Secret `AIRTABLE_API_KEY` และ `AIRTABLE_BASE_ID`; `AIRTABLE_TABLE_NAME` เป็น optional หากไม่มี Secret ทั้งสองรายการแรก Workflow จะไม่ผูก Airtable secrets เข้ากับ Cloud Run

## Deploy Service Account permissions

Deploy Service Account ที่อยู่ใน `GCP_SERVICE_ACCOUNT_JSON` ต้องมีสิทธิ์อย่างน้อย:

- `roles/artifactregistry.writer`
- `roles/run.admin`
- `roles/iam.serviceAccountUser` สำหรับ Runtime Service Account

Runtime Service Account ต้องมี `roles/secretmanager.secretAccessor` ตามขั้นตอนด้านบน

## Build และ Runtime

- Dockerfile ใช้ `npm run build:render` และตรวจสอบ Nitro artifacts ผ่าน `scripts/verify-render-build.mjs`
- Container เปิดพอร์ต `8080` และใช้ `HOST=0.0.0.0`
- `VITE_*` เป็นค่า frontend configuration ที่ถูกฝังใน bundle ตอน Build ห้ามใส่ server secrets ในตัวแปรกลุ่มนี้
- Server secrets ถูกผูกจาก Google Secret Manager ตอน Deploy ไม่ส่งผ่าน Docker build arguments

## Verification หลัง Deploy

Workflow ตรวจสอบตามลำดับ:

1. ตรวจสอบ GitHub Variables และ `GCP_SERVICE_ACCOUNT_JSON`
2. Authenticate Google Cloud ด้วย Service Account JSON
3. ตรวจสอบ Runtime Secrets ใน Google Secret Manager
4. Docker Build และตรวจสอบ image
5. Push image และตรวจสอบ Artifact Registry
6. Deploy Cloud Run revision
7. ตรวจสอบ Ready condition และ revision ล่าสุด
8. เรียก Service URL และต้องได้ HTTP 200

หากขั้นตอนใดล้มเหลว Workflow จะหยุดและแสดงขั้นตอนที่ไม่ผ่าน โดยไม่รายงานว่า Deploy สำเร็จ
