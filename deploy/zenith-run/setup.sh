#!/usr/bin/env bash
# Run once in Google Cloud Shell. Arguments are a project number and a public verifier.
set -euo pipefail
cd "$(dirname "$0")"
[[ ${1:-} =~ ^[0-9]{6,16}$ && ${2:-} =~ ^[a-zA-Z0-9_-]{43}$ ]] || { echo "Use the setup command from Zenith Settings."; exit 1; }
project=$(gcloud projects describe "$1" --format='value(projectId)')
[[ -n $project ]] || { echo "Select the account that owns your Zenith project."; exit 1; }
region=us-central1
name=zenith-inference
identity="zenith-runtime@$project.iam.gserviceaccount.com"
host="$region-docker.pkg.dev"
image="$host/$project/$name/droid:cli-1-38-0"
cloud() { gcloud --project="$project" "$@"; }
echo "Project $project ($1). Region $region. This will create or update $name."
echo "One public HTTPS endpoint with Zenith authentication, 0–1 instances, one private Docker repository and one runtime account. Google charges may apply."
billing=$(cloud billing projects describe "$project" --format='value(billingEnabled)')
if [[ ${billing,,} != true ]]; then
  echo "Billing is disabled. No services created. Review https://console.cloud.google.com/billing/linkedaccount?project=$project"
  exit 1
fi
read -r -p "Deploy Zenith Droid? [y/N] " answer
[[ ${answer,,} == y ]] || exit 0
cloud services enable run.googleapis.com artifactregistry.googleapis.com iam.googleapis.com
existing=$(cloud run services list --region="$region" --filter="metadata.name=$name" --format='value(metadata.name)')
if [[ -n $existing ]]; then
  label=$(cloud run services describe "$name" --region="$region" --format='value(metadata.labels.zenith)')
  [[ $label == inference ]] || { echo "This name is in use by another service. Stopping."; exit 1; }
fi
cloud iam service-accounts describe "$identity" >/dev/null 2>&1 ||
  cloud iam service-accounts create zenith-runtime --display-name="Zenith inference only"
cloud artifacts repositories describe "$name" --location="$region" >/dev/null 2>&1 ||
  cloud artifacts repositories create "$name" --repository-format=docker --location="$region"
export DOCKER_CONFIG
DOCKER_CONFIG=$(mktemp -d)
trap 'rm -rf "$DOCKER_CONFIG"' EXIT
cloud auth print-access-token | docker login -u oauth2accesstoken --password-stdin "https://$host"
docker build --platform linux/amd64 --tag "$image" .
docker run --rm "$image" /usr/local/bin/droid --version
docker push "$image"
cloud run deploy "$name" --region="$region" --image="$image" --service-account="$identity" \
  --execution-environment=gen2 --min=0 --max=1 --concurrency=1 --cpu=1 --memory=1Gi --cpu-throttling --timeout=100s \
  --labels=zenith=inference --no-invoker-iam-check --set-env-vars="ZENITH_TOKEN_HASH=$2" --quiet
echo "Deployment complete. Return to Zenith Settings and check Cloud Run."
