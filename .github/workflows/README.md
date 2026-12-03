# GitHub Actions Workflows

## Cloud Run Deployment

Workflow: `.github/workflows/cloud-run-deploy.yml`

- Trigger: manual only via **Actions → Deploy to Cloud Run → Run workflow**
- Authentication: Google Service Account JSON from GitHub Secret `GCP_SERVICE_ACCOUNT_JSON`
- Build: Dockerfile with `npm run build:render`
- Registry: Google Artifact Registry
- Runtime secrets: Google Secret Manager
- Verification: Cloud Run Ready revision and HTTP 200

No automatic deployment is triggered by pushing or merging to `main`.

### Required GitHub Variables

Set these in **Settings → Secrets and variables → Actions → Variables**:

- `GCP_PROJECT_ID`
- `GCP_REGION`
- `CLOUD_RUN_SERVICE`
- `GAR_REPOSITORY`
- `CLOUD_RUN_RUNTIME_SERVICE_ACCOUNT`
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`
- `VITE_FIREBASE_APP_ID`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_MEASUREMENT_ID`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`

### Required GitHub Secrets

Set these in **Settings → Secrets and variables → Actions → Secrets**:

- `GCP_SERVICE_ACCOUNT_JSON`: JSON key for the Google Cloud deployment service account
- `VITE_FIREBASE_API_KEY`: Firebase browser API key
- `VITE_LINE_LIFF_ID`: LINE LIFF ID

Do not configure WIF variables for this workflow. Never commit service-account JSON or other secret values to the repository.

### Required Google Secret Manager Secrets

The workflow checks for a latest version of each required secret before building:

- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `GOOGLE_SERVICE_ACCOUNT_JSON`

The Cloud Run runtime service account must have `roles/secretmanager.secretAccessor`.

Airtable is optional. The workflow binds `AIRTABLE_API_KEY` and `AIRTABLE_BASE_ID` only when both secrets exist; `AIRTABLE_TABLE_NAME` is also bound when present.

### Google Cloud Permissions

Deployment service account:

- `roles/artifactregistry.writer`
- `roles/run.admin`
- `roles/iam.serviceAccountUser` on the runtime service account

Runtime service account:

- `roles/secretmanager.secretAccessor`

### Troubleshooting

- **Authentication failed**: verify that `GCP_SERVICE_ACCOUNT_JSON` contains a valid JSON key and that the service account has the deployment roles.
- **Runtime secret validation failed**: create the missing Secret Manager secrets and add a `latest` version.
- **Revision not Ready**: check the Cloud Run revision conditions and runtime service account access to Secret Manager.
- **HTTP health check failed**: inspect the Cloud Run service logs in Google Cloud Console.
- **Image push failed**: verify the Artifact Registry repository exists in `GCP_REGION` and the deployment service account has Artifact Registry Writer.
