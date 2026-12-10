# Security policy

boardapp holds people's GitHub access, so we take security reports seriously and thank everyone who sends one.

## Supported versions

Only the `main` branch is supported. Fixes land on `main` and reach the hosted copy with its next deploy. If you
run your own copy, update to the latest `main` (see the self-hosting guide, "Updating to a new version").

## How to report a vulnerability

Please report privately. **Do not open a public issue, discussion or pull request for a vulnerability.**

1. Open the repository's **Security** tab on GitHub: https://github.com/bazl-E/boardapp/security
2. Choose **Report a vulnerability**. This uses GitHub's private vulnerability reporting, so only the maintainers
   see it.
3. Fill in the form with the details below.

## What to include

- What the problem is and what an attacker could do with it (read someone's data, act as them, deny service).
- Steps to reproduce: the requests, inputs or pages involved, and the expected and actual result.
- The commit or date of the code you tested, and whether you tested the hosted copy or your own.
- Any proof of concept, kept to the minimum needed to show the problem.
- Whether you would like to be credited, and how.

Never include real tokens, passwords or other people's data. Test only with accounts and repositories you own.

## What to expect

- A maintainer acknowledges the report in the private advisory and keeps you updated there.
- We confirm the problem, agree on its severity with you, prepare a fix and a test, and release it.
- When the fix is out, we publish a GitHub security advisory and credit you if you wish.
- Please give us a reasonable time to fix the problem before you talk about it publicly. We will agree on timing
  with you in the advisory.

## Scope

In scope:

- The code in this repository: the Worker and its API (`worker/`), the MCP server and its OAuth endpoints
  (`worker/src/mcp/`), the app (`app/`), shared code (`shared/`), deploy scripts, workflows and the website (`site/`).
- The hosted copy run by the project, for problems in this code or its configuration.

Out of scope:

- Weaknesses in GitHub, Cloudflare, browsers or other services themselves (report those to their owners).
- Copies run by other people, unless the problem is in this code.
- Denial of service by sheer volume, spam, social engineering and physical attacks.
- Findings from automated scanners without a demonstrated impact, and missing best-practice headers that have no
  exploit.
- Limits that come from GitHub's model and are documented (for example, everyone who can read a repository can read
  its issues).

## Safe harbour

We will not take action against anyone who reports in good faith, follows this policy, avoids harming other people's
data and privacy, and gives us a chance to fix the problem first.

More about how boardapp protects people: https://github.com/bazl-E/boardapp/blob/main/site/help/security.html
