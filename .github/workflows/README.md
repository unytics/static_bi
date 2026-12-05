# Workflows

## `tests.yml`: checks on every pull request and push

Unit tests, the tests of the Python package (`python/tests`, which read the same `tests/fixtures/` as the unit tests) and of the playground, a strict build of the site, and the browser tests in Chromium, Firefox and WebKit (the engine of Safari).

## `release.yml`: publish a version

Releases are made on purpose, not on every push to `main`. Set the version in `package.json` (`npm version 1.3.1 --no-git-tag-version`), add its section to `CHANGELOG.md`, merge, then in the Actions tab: **Release > Run workflow**, with the version (for instance `1.3.1`).

The workflow runs the unit tests and builds `dist/bi-components.js` and `dist/bi-components-host.js`, then:

- publishes the package `bi-components` on npm, served by jsDelivr at `https://cdn.jsdelivr.net/npm/bi-components@1.4.0/dist/bi-components.js`. No token: npm trusts this workflow (Trusted Publishing, set on npmjs.com in the settings of the package), and attaches provenance to the version;
- creates the tag `v1.4.0` and the GitHub release, with the section of the changelog as notes. The tag also serves the modules of `src/`: `https://cdn.jsdelivr.net/gh/unytics/bi-components@v1.4.0/src/...`.

A version already on npm is skipped, so a run that failed after publishing can be run again.

The Python package (`python/`) is not published yet: the steps are in the workflow, commented. To turn them on, reserve the name `bi-components` on PyPI and set up Trusted Publishing for this workflow there, then uncomment them. The package takes its version from `package.json`: one number for npm and PyPI.

## `publish-docs.yml`: documentation site

Builds the site with mkdocs (`mkdocs.yml` at the root, pages in [`docs/`](../../docs)) and pushes it to the `gh-pages` branch, on every push to `main` that touches `mkdocs.yml`, `docs/`, `src/` or the build (`scripts/build.mjs`, `scripts/mkdocs_hooks.py`, `package.json`, `package-lock.json`). No setup is needed: GitHub Pages serves that branch at `https://unytics.io/bi-components/`.

`docs/src` is a link to [`src/`](../../src) and `docs/dist` to `dist/`, built by the workflow: the modules are published with the site at `/bi-components/src/`, and the built files at `/bi-components/dist/` (`bi-components.js`, `bi-components-host.js`).

Once GitHub Pages serves the new version, the workflow purges everything under `unytics.io/bi-components` from the Cloudflare cache, so visitors get it at once. This uses the `CLOUDFLARE_API_TOKEN` secret, which needs the **Cache Purge** permission on the `unytics.io` zone; without it the site is still published and the step only shows a warning.

## `preview-docs.yml`: previews of the `dev` branch and of pull requests on Cloudflare Pages

Every push to `dev` builds the site as `publish-docs.yml` does, and deploys it to the Cloudflare Pages project `bi-components-dev`: what the next merge into `main` will publish. The address is `https://bi-components-dev.pages.dev/bi-components/`, unless that name is taken on `pages.dev`: the address in use is in the summary of each run, and on the pull request of the branch (environment `dev`).

- Every pull request from a branch of this repository gets its own preview, of the site as it would be once merged: `https://pr-<number>.bi-components-dev.pages.dev/bi-components/`, updated at each push. The address is on the pull request ("View deployment", environment `pull-request-preview`). A pull request from a fork gets none: its runs cannot read the secrets.
- The project is created by the first run. Nothing to set up in Cloudflare.
- The site is served under `/bi-components`, as on `unytics.io`, and its pages load the components built from `dev`.
- The Python examples (playground, Streamlit) are not deployed: their links lead to the published ones, and the page that calls the playground's API ([`fastapi-direct`](../../docs/examples/fastapi-direct.md)) is answered by the published server. This is the job of [`cloudflare/preview/_worker.js`](cloudflare/preview/_worker.js).
- Search engines are told not to index the preview.

It uses the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets described below. The token needs one more permission than for the Worker: **Account > Cloudflare Pages > Edit** (Cloudflare dashboard: My Profile > API Tokens > edit the token). Without it, the run stops with a message that says so.

## `deploy-playground.yml`: the Python examples on Cloud Run

Builds one image from [`docs/examples/playground`](../../docs/examples/playground) (the interface prepared at build time, tests run during the build; BI Components is imported from the site, except in the basic Streamlit example, which shows the build carried by the Python package) and deploys it as three Cloud Run services, on every push to `main` that touches the examples or the Python package (`python/`), which the image installs. It can also be started by hand from the Actions tab, on `main`.

| Service | Runs (`SERVER`) | Address on `unytics.io` |
|---|---|---|
| `bi-components-playground` | the playground served by FastAPI | `/bi-components/examples/playground/` |
| `bi-components-streamlit` | the same playground served by Streamlit | `/bi-components/examples/playground-streamlit/` |
| `bi-components-streamlit-example` | the basic Streamlit example | `/bi-components/examples/streamlit-basic/` |

The two Streamlit services keep the names they were created with, so that no orphan service is left behind. All three use the same two service accounts.

It then deploys a Cloudflare Worker, [`cloudflare/`](cloudflare), which forwards each of these addresses to its service (WebSockets included) and redirects the addresses that moved: `/static_bi*` (former name of the project), `/bi-components/docs*` (the site used to live under `/docs/`), and the examples that were renamed or removed. Other pages under `/bi-components/examples/` pass through to the static site.

GitHub authenticates to Google Cloud with **Workload Identity Federation**: no key is stored in GitHub, and only workflows of this repository running on `main` can deploy.

### One-time setup

**1. Google Cloud.** Open [Cloud Shell](https://shell.cloud.google.com), set the two variables at the top, and paste the whole block. It is safe to run again: what already exists is kept.

```bash
(
  PROJECT_ID=unytics            # Google Cloud project
  REGION=europe-west1           # Cloud Run and Artifact Registry region
  GITHUB_REPO=unytics/bi-components

  set -eu
  # The numeric ID of the repository does not change when the repository is renamed
  GITHUB_REPO_ID=$(curl -fsSL "https://api.github.com/repos/$GITHUB_REPO" | python3 -c 'import json, sys; print(json.load(sys.stdin)["id"])')
  gcloud config set project "$PROJECT_ID"
  PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')
  DEPLOYER="bi-components-deployer@$PROJECT_ID.iam.gserviceaccount.com"
  RUNTIME="bi-components-runtime@$PROJECT_ID.iam.gserviceaccount.com"
  # IAM is eventually consistent: a service account created a few seconds ago may not be visible yet
  retry() { for attempt in 1 2 3 4 5 6; do "$@" && return 0; echo "Not ready yet, retrying in 10 s ($attempt/6)"; sleep 10; done; return 1; }

  echo "== APIs"
  gcloud services enable run.googleapis.com artifactregistry.googleapis.com iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com

  echo "== Image repository"
  gcloud artifacts repositories describe bi-components --location="$REGION" >/dev/null 2>&1 \
    || gcloud artifacts repositories create bi-components --repository-format=docker --location="$REGION" --description="BI Components examples"

  echo "== Service accounts"
  gcloud iam service-accounts describe "$RUNTIME" >/dev/null 2>&1 \
    || gcloud iam service-accounts create bi-components-runtime --display-name="BI Components playground runtime (no role)"
  gcloud iam service-accounts describe "$DEPLOYER" >/dev/null 2>&1 \
    || gcloud iam service-accounts create bi-components-deployer --display-name="BI Components GitHub deployer"

  echo "== Deployer permissions"
  retry gcloud projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$DEPLOYER" --role=roles/run.admin --condition=None --quiet >/dev/null
  retry gcloud artifacts repositories add-iam-policy-binding bi-components --location="$REGION" --member="serviceAccount:$DEPLOYER" --role=roles/artifactregistry.writer --quiet >/dev/null
  retry gcloud iam service-accounts add-iam-policy-binding "$RUNTIME" --member="serviceAccount:$DEPLOYER" --role=roles/iam.serviceAccountUser --quiet >/dev/null

  echo "== GitHub Actions identity (main branch of $GITHUB_REPO only)"
  gcloud iam workload-identity-pools describe github --location=global >/dev/null 2>&1 \
    || gcloud iam workload-identity-pools create github --location=global --display-name="GitHub Actions"
  MAPPING="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id,attribute.ref=assertion.ref"
  CONDITION="assertion.repository_id == '$GITHUB_REPO_ID' && assertion.ref == 'refs/heads/main'"
  if gcloud iam workload-identity-pools providers describe bi-components --location=global --workload-identity-pool=github >/dev/null 2>&1; then
    gcloud iam workload-identity-pools providers update-oidc bi-components --location=global --workload-identity-pool=github --attribute-mapping="$MAPPING" --attribute-condition="$CONDITION"
  else
    gcloud iam workload-identity-pools providers create-oidc bi-components --location=global --workload-identity-pool=github --display-name="$GITHUB_REPO" \
      --issuer-uri="https://token.actions.githubusercontent.com" --attribute-mapping="$MAPPING" --attribute-condition="$CONDITION"
  fi
  retry gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER" --role=roles/iam.workloadIdentityUser --quiet >/dev/null \
    --member="principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository_id/$GITHUB_REPO_ID"

  echo
  echo "== Done. GitHub repository secrets:"
  echo "GCP_PROJECT_ID=$PROJECT_ID"
  echo "GCP_REGION=$REGION"
  echo "GCP_WORKLOAD_IDENTITY_PROVIDER=projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/providers/bi-components"
  echo "GCP_SERVICE_ACCOUNT=$DEPLOYER"
)
```

What it creates:

| Resource | Name | Purpose |
|---|---|---|
| Artifact Registry repository | `bi-components` | Docker images |
| Service account | `bi-components-runtime` | Identity of the running app. No role: the app needs no Google Cloud access. |
| Service account | `bi-components-deployer` | Used by the workflow. Cloud Run Admin on the project, Artifact Registry Writer on the repository, Service Account User on the runtime account. |
| Workload identity pool / provider | `github` / `bi-components` | Lets GitHub Actions act as the deployer, for this repository and branch `main` only |

**2. GitHub.** Add the four lines printed at the end as repository **secrets** (Settings > Secrets and variables > Actions > Secrets).

**3. Cloudflare.** In the Cloudflare dashboard: My Profile > API Tokens > Create Token, template **Edit Cloudflare Workers**, limited to your account and to the `unytics.io` zone. Then in GitHub:

- the token as a repository secret named `CLOUDFLARE_API_TOKEN`;
- your Cloudflare account ID (on the Workers & Pages overview, or in the dashboard URL) as a repository secret named `CLOUDFLARE_ACCOUNT_ID`.

The workflow reads six secrets in all; they appear as `***` in the run logs.

**4. Deploy.** Push to `main`, or start the workflow by hand. The Worker is `bi-components-router`.

**5. Contact button (optional).** The "New chat" dialog of the playground has a contact button. It leads to `CONTACT_URL` (label: `CONTACT_LABEL`), two values set at the top of the workflow and passed to the Cloud Run services; when `CONTACT_URL` is empty, the button leads to the issues of the repository.

### If your organisation restricts public services

The service is deployed with `--allow-unauthenticated`. If the organisation policy "Domain restricted sharing" is enforced, that step is refused and an administrator has to allow public access for this project.
