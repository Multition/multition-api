#!/usr/bin/env bash
set -euo pipefail

: "${AWS_REGION:?Set AWS_REGION}" "${ECR_REPOSITORY:?Set ECR_REPOSITORY}"
: "${EC2_INSTANCE_ID:?Set EC2_INSTANCE_ID}" "${API_BASE_URL:?Set API_BASE_URL}"
[[ "$GITHUB_SHA" =~ ^[a-f0-9]{40}$ && "$EC2_INSTANCE_ID" =~ ^i-[a-f0-9]+$ ]]
[[ "$API_BASE_URL" =~ ^https://[a-zA-Z0-9.-]+/?$ ]] || {
  echo 'API_BASE_URL must be an HTTPS origin.' >&2
  exit 1
}

current_main=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)
if [[ "$current_main" != "$GITHUB_SHA" ]]; then
  echo "Skipping revision $GITHUB_SHA because main has moved to $current_main."
  exit 0
fi

aws_account=$(aws sts get-caller-identity --query Account --output text)
repository_uri="$aws_account.dkr.ecr.$AWS_REGION.amazonaws.com/$ECR_REPOSITORY"
aws ecr get-login-password --region "$AWS_REGION" |
  docker login --username AWS --password-stdin "${repository_uri%%/*}"

for image in api migrate; do
  tag=$GITHUB_SHA
  if [[ "$image" == migrate ]]; then
    tag="migrate-$tag"
  fi
  existing=$(aws ecr batch-get-image --repository-name "$ECR_REPOSITORY" \
    --image-ids "imageTag=$tag" --query 'images[0].imageId.imageDigest' --output text)
  if [[ "$existing" == None ]]; then
    docker tag "multition-$image:$GITHUB_SHA" "$repository_uri:$tag"
    docker push "$repository_uri:$tag"
  fi
done

script_dir=$(cd -- "$(dirname -- "$0")" && pwd)
parameters=$(jq -cn --rawfile deploy "$script_dir/deploy-ec2.sh" --rawfile check "$script_dir/check-api.sh" \
  --arg revision "$GITHUB_SHA" --arg repository "$repository_uri" --arg region "$AWS_REGION" --arg url "$API_BASE_URL" '
  {executionTimeout: ["900"], commands: [
    "set -eu",
    "dir=$(mktemp -d /run/multition-release.XXXXXX)",
    "trap '\''rm -rf -- \"$dir\"'\'' EXIT",
    ("printf %s " + ($deploy | @sh) + " > \"$dir/deploy-ec2.sh\""),
    ("printf %s " + ($check | @sh) + " > \"$dir/check-api.sh\""),
    ("bash \"$dir/deploy-ec2.sh\" " + ([$revision, $repository, $region, $url] | @sh))
  ]}')
command_id=$(aws ssm send-command --document-name AWS-RunShellScript \
  --instance-ids "$EC2_INSTANCE_ID" --timeout-seconds 90 --parameters "$parameters" \
  --comment "Multition API $GITHUB_SHA" --query 'Command.CommandId' --output text)

echo "SSM command: $command_id"
printf '### Multition API %s\n\nSSM command `%s`\n' "$GITHUB_SHA" "$command_id" >> "$GITHUB_STEP_SUMMARY"
for ((attempt = 1; attempt <= 210; attempt++)); do
  if status=$(aws ssm get-command-invocation --command-id "$command_id" \
    --instance-id "$EC2_INSTANCE_ID" --query Status --output text 2>&1); then
    case "$status" in
      Pending|InProgress|Delayed|Cancelling) ;;
      Success)
        echo 'Public health, readiness and Swagger checks passed.' | tee -a "$GITHUB_STEP_SUMMARY"
        exit 0
        ;;
      *)
        echo "SSM command finished with status $status. See the command in AWS Systems Manager." >&2
        exit 1
        ;;
    esac
  elif [[ "$status" != *InvocationDoesNotExist* ]]; then
    echo "$status" >&2
    exit 1
  fi
  sleep 5
done

echo "Timed out waiting for SSM command $command_id. Check its status before retrying." >&2
exit 1
