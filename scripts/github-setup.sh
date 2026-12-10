#!/usr/bin/env bash
# Applies the repository settings described in docs/github-setup.md with the GitHub CLI (`gh api`).
#
#   scripts/github-setup.sh                 shows what it would do and changes nothing
#   scripts/github-setup.sh --apply         asks before each change, then makes it
#   scripts/github-setup.sh --apply --repo owner/name
#
# Idempotent: it reads the current state first, updates the ruleset by name instead of adding a second one, and
# skips the environment's branch policy when it already exists. It never reads, prints or sets secret values; the
# production secrets are set by hand (the commands are printed at the end).
# Needs: gh signed in as a repository admin (`gh auth status`).
set -euo pipefail

REPO="bazl-E/boardapp"
APPLY=0
while [ $# -gt 0 ]; do
	case "$1" in
		--apply) APPLY=1 ;;
		--repo) REPO="${2:?--repo needs owner/name}"; shift ;;
		-h|--help) sed -n '2,12p' "$0"; exit 0 ;;
		*) echo "unknown option: $1" >&2; exit 2 ;;
	esac
	shift
done

command -v gh >/dev/null || { echo "STOP: the GitHub CLI (gh) is not installed." >&2; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "STOP: gh is not signed in. Run 'gh auth login' first." >&2; exit 1; }

OWNER="${REPO%%/*}"
RULESET_NAME="main protection"
# Job names from .github/workflows/ci.yml; they are the required status checks.
CHECKS=("Typecheck, unit tests and build" "Playwright (mock)")

if [ "$APPLY" = 1 ]; then
	echo "Repository: $REPO (changes are made only after you answer y)"
else
	echo "Repository: $REPO (dry run: nothing is changed; run again with --apply to make the changes)"
fi

# step <description> <method> <path> [json-body]
step() {
	local what="$1" method="$2" path="$3" body="${4:-}"
	printf '\n==> %s\n    %s %s\n' "$what" "$method" "$path"
	[ -n "$body" ] && printf '%s\n' "$body" | sed 's/^/    /'
	if [ "$APPLY" != 1 ]; then
		echo "    (dry run)"
		return 0
	fi
	local answer
	read -r -p "    Apply this change? [y/N] " answer </dev/tty
	case "$answer" in
		y|Y|yes)
			if [ -n "$body" ]; then
				printf '%s' "$body" | gh api -X "$method" "$path" --input - >/dev/null
			else
				gh api -X "$method" "$path" >/dev/null
			fi
			echo "    done"
			;;
		*) echo "    skipped" ;;
	esac
}

# 1. Merge settings: squash or rebase only (linear history), delete merged branches.
step "Merge settings: squash and rebase only, delete head branches after merge" PATCH "repos/$REPO" \
'{"allow_merge_commit":false,"allow_squash_merge":true,"allow_rebase_merge":true,"delete_branch_on_merge":true}'

# 2. Ruleset on the default branch.
CHECKS_JSON=$(printf '{"context":"%s"},' "${CHECKS[@]}")
CHECKS_JSON="[${CHECKS_JSON%,}]"
RULESET=$(cat <<EOF
{
  "name": "$RULESET_NAME",
  "target": "branch",
  "enforcement": "active",
  "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"], "exclude": [] } },
  "bypass_actors": [ { "actor_id": 5, "actor_type": "RepositoryRole", "bypass_mode": "always" } ],
  "rules": [
    { "type": "deletion" },
    { "type": "non_fast_forward" },
    { "type": "required_linear_history" },
    { "type": "pull_request", "parameters": {
        "required_approving_review_count": 1,
        "dismiss_stale_reviews_on_push": true,
        "require_code_owner_review": true,
        "require_last_push_approval": false,
        "required_review_thread_resolution": false } },
    { "type": "required_status_checks", "parameters": {
        "strict_required_status_checks_policy": true,
        "required_status_checks": $CHECKS_JSON } }
  ]
}
EOF
)
RULESET_ID=$(gh api "repos/$REPO/rulesets" --jq ".[] | select(.name == \"$RULESET_NAME\") | .id" 2>/dev/null | head -1 || true)
if [ -n "$RULESET_ID" ]; then
	step "Update the ruleset '$RULESET_NAME' (id $RULESET_ID) on main" PUT "repos/$REPO/rulesets/$RULESET_ID" "$RULESET"
else
	step "Create the ruleset '$RULESET_NAME' on main" POST "repos/$REPO/rulesets" "$RULESET"
fi

# 3. Actions: read-only token by default, Actions may not approve or create pull requests.
step "Actions: read-only GITHUB_TOKEN by default; workflows may not create or approve pull requests" \
	PUT "repos/$REPO/actions/permissions/workflow" '{"default_workflow_permissions":"read","can_approve_pull_request_reviews":false}'

# 4. Actions: workflows from every outside contributor wait for approval.
step "Actions: require approval before running workflows from all outside contributors" \
	PUT "repos/$REPO/actions/permissions/fork-pr-contributor-approval" '{"approval_policy":"all_external_contributors"}'

# 5. Actions: only GitHub's own actions plus the few third-party ones the workflows use.
step "Actions: allow only selected actions" PUT "repos/$REPO/actions/permissions" '{"enabled":true,"allowed_actions":"selected"}'
step "Actions: the selected actions (GitHub-owned, plus pnpm/action-setup)" PUT "repos/$REPO/actions/permissions/selected-actions" \
	'{"github_owned_allowed":true,"verified_allowed":false,"patterns_allowed":["pnpm/action-setup@*"]}'

# 6. The production environment: the owner reviews every deploy, from main only.
OWNER_ID=$(gh api "users/$OWNER" --jq .id 2>/dev/null || echo "")
if [ -z "$OWNER_ID" ]; then
	echo "STOP: could not read the id of $OWNER." >&2
	exit 1
fi
step "Environment 'production': required reviewer $OWNER, custom deployment branches" PUT "repos/$REPO/environments/production" \
"{\"reviewers\":[{\"type\":\"User\",\"id\":$OWNER_ID}],\"prevent_self_review\":false,\"deployment_branch_policy\":{\"protected_branches\":false,\"custom_branch_policies\":true}}"
HAS_MAIN=$(gh api "repos/$REPO/environments/production/deployment-branch-policies" --jq '.branch_policies[] | select(.name == "main" and .type == "branch") | .id' 2>/dev/null || true)
if [ -n "$HAS_MAIN" ]; then
	printf '\n==> Environment branch policy: main is already the allowed branch (nothing to do)\n'
else
	step "Environment 'production': deploy from main only" POST "repos/$REPO/environments/production/deployment-branch-policies" '{"name":"main","type":"branch"}'
fi

# 7. Security features.
step "Secret scanning and push protection on" PATCH "repos/$REPO" \
	'{"security_and_analysis":{"secret_scanning":{"status":"enabled"},"secret_scanning_push_protection":{"status":"enabled"}}}'
step "Private vulnerability reporting on" PUT "repos/$REPO/private-vulnerability-reporting"
step "Dependabot alerts on" PUT "repos/$REPO/vulnerability-alerts"
step "Dependabot security updates on" PUT "repos/$REPO/automated-security-fixes"

cat <<EOF

Not done by this script (secret values are never handled here). Set the production secrets yourself; each command
prompts for the value:

  gh secret set CLOUDFLARE_API_TOKEN --env production --repo $REPO
  gh secret set CLOUDFLARE_ACCOUNT_ID --env production --repo $REPO

Then check everything in the browser: Settings, Rules; Settings, Actions; Settings, Environments; Settings,
Code security (docs/github-setup.md lists what each should show).
EOF
