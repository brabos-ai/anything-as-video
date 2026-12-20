# Security policy

## Reporting a vulnerability

Please do not open a public issue for security problems.

Report it privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Include what you found, how to reproduce it and the version or commit you tested.

We will acknowledge the report, keep you updated while we work on a fix and credit you in the release notes if you want.

## Scope

Things we care about most:

- The installers (`install.sh`, `install.ps1`) and `aav update`, which download and verify release files.
- Anything that could leak tokens, secrets or private code into a rendered video, a log or a run folder.
- Rendering or capture escaping its isolated run folder, or reaching the network when it should be offline.

## Supported versions

Only the latest release receives security fixes.
