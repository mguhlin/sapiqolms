# Production readiness and security review

## Deployment decision

**Conditional go for a controlled staging pilot; no-go for unrestricted production
until the deployment gates below have evidence.** The corrected source passed the
local checks recorded here. That does not establish that an organization's host,
identity providers, recovery procedures, or expected traffic are ready.

This assessment applies to the source changes accompanying this report, based on
commit `5935432` (application version 1.13.1, schema 22). Older release archives do
not include these changes automatically. No production PHP host or credentials
were supplied; no organizational LMS was deployed or modified. GitHub Pages is
the project introduction, not an LMS installation.

## Scope and method

The review traced authentication and MFA, password reset, SSO and LTI identity
binding, session revocation and impersonation, administrator/developer/manager
permissions, API scopes, course access and answer-key removal, progress and quiz
grading, assignments and attachments, HTML sanitization, import/archive handling,
SSRF controls, backups/restores, signed updates, and server/container configuration.
The repository has 121 tracked PHP files, including application, installer and
test code; the application PHP modules contain roughly 13,000 lines.

Work combined manual source review with isolated PHP/SQLite HTTP tests, disposable
MariaDB databases, process contention, browser journeys, and a Docker/Apache
installation. Tests use disposable accounts, databases and course folders. The
existing baseline passed before changes. An added LTI collision regression failed
against the original implementation, then passed with the correction.

This is an engineering source review and targeted regression assessment. It is
not exhaustive fuzzing, an independent penetration test, a load certification,
or a privacy/accessibility compliance certification. Severity below expresses
engineering impact and preconditions, not a calculated CVSS score.

## Findings addressed

| ID | Severity | Evidence and impact before correction | Correction and regression evidence |
| --- | --- | --- | --- |
| S01 | High | Manager member-add endpoints accepted any existing email. A manager could claim an unrelated learner, view/edit their global profile and enrollments, and reset their password. | Existing accounts must already belong to a managed group or organization; an administrator must assign outsiders first. Delegated editors cannot replace passwords, including whitespace passwords. Guards run before profile writes. PHP scope tests and HTTP group/org claim, legitimate member, forged reset and no-mutation checks pass. |
| S02 | High | LTI provisioning looked up a predictable synthetic email and returned that account without checking its authentication provider. A local preclaim could be reused by an LTI launch. | Resolve established users by `auth_provider=lti` plus the platform-derived subject identity. Reject email collisions without authenticating or merging the local account. The preclaim regression and stable-subject tests pass. |
| S03 | High | An API key remained usable after its issuing administrator was demoted or deleted. | Authentication requires an existing administrator owner. Demotion, deletion and ordinary valid-key cases are tested. Orphaned/unowned keys require rotation. |
| S04 | Medium | Enrollment-code seat checks, enrollment writes and counters were separate operations. Simultaneous redeemers could exceed the limit; prior redeemers skipped expiration/deactivation checks. | A transaction locks the code before checking eligibility and writes all grants/redemptions/counters together. Active repeat redemption reuses a seat; expired/deactivated codes fail. One success across eight distinct concurrent users on both database drivers. |
| S05 | Medium | A retained `pending_code` session flag could permit closed-site registration after the invitation expired, was revoked, or ran out of seats. | Revalidate the invitation whenever deciding whether registration is allowed; discard stale state. Closed signup, active invitation, exhaustion and expiration checks pass. Course grants still use the transactional redemption check. |
| S06 | Medium | LTI launch-state selection and deletion did not check whether another request had already consumed the state. | Require exactly one deleted state row before token verification/provisioning. One success across eight simultaneous signed launch requests on SQLite and MariaDB. |
| S07 | Medium | Trusted-proxy handling accepted the leftmost forwarded address, including attacker-supplied values preserved by an appending proxy. This weakened IP throttling and audit attribution. | Walk from the socket through explicitly trusted hops, stopping at the first untrusted address. Test spoofed prefixes, multiple trusted hops, untrusted sockets and malformed headers. The proxy must still append or replace client headers correctly. |
| S08 | Medium | JSON endpoints read entire bodies into memory. The quiz limit ran after the unbounded read; scalar JSON could also reach array-oriented handlers. | Bound reads before decoding: 2,000,000 bytes for APIs, 10,000,000 for editor saves. Require a JSON object for JSON media types. HTTP oversize and scalar-input checks pass. Media upload limits remain separate. |
| S09 | Medium | With mail disabled, the public password-reset endpoint created a bearer reset token and logged its full URL. | Public offline requests create no reset token or secret log entry. Administrators retain their private reset-link workflow. The no-token database assertion passes. |
| S10 | Low | Valid API keys making scope-denied requests bypassed the per-key request counter. | Record authenticated attempts before checking scopes; HTTP regression verifies a denied request contributes to the counter. |
| S11 | High deployment risk | The Docker minimum and preflight security table stopped at older PHP fixes; CI still included unsupported PHP 8.1. | Raise the Docker 8.3 floor to 8.3.37, require fresh base-image pulls in CI, and test maintained PHP 8.3/8.4/8.5 branches. Add `preflight.php --production`, which rejects below-floor/unsupported runtimes and unusable installation paths. Local PHP 8.4.28 and container PHP 8.3.37 meet the floor. |

The PHP runtime requirements were cross-checked against the official
[PHP changelog](https://www.php.net/ChangeLog-8.php) and
[supported branches](https://www.php.net/supported-versions.php/). Version floors
are minimums, not a reason to skip later security patches. Vendor-backported
packages need an operator assessment if their version strings fall below a floor.

## Verification evidence

| Check | Result and scope |
| --- | --- |
| `python3 tests/run.py` | **Passed:** 105 PHP security checks, 49 HTTP checks, 9 author-preview checks, database/content recovery round trip, Markdown URL checks, and PHP/JavaScript/shell/Python syntax checks. Baseline was 84 security and 39 HTTP checks. |
| `python3 tests/concurrency.py` | **Passed:** reset, quiz attempt, MFA code, assignment revision, enrollment-code seat, and LTI launch each allow exactly one success among eight independent PHP workers. |
| `python3 tests/mysql.py` | **Passed:** the same six contention cases on disposable MariaDB, plus schema initialization, assignment grading/completion, dump and complete recovery. |
| `python3 tests/recovery.py` | **Passed:** custom SQLite relocation, keeping destination configuration, and rejection of a corrupted archive before destination writes. |
| `python3 tests/upgrades.py` | **Passed:** upgrade from actual 1.12.1 source to current code, additive schema migration, code rollback, signed package acceptance, and rejection of unsigned/tampered packages. |
| `python3 tests/smtp.py` | **Passed:** local SMTP greeting, recipient, DATA, headers and dot-stuffing fixture. No external provider or TLS delivery assertion. |
| `npm ci --ignore-scripts` and `npm audit --audit-level=low` | **Passed:** zero reported advisories for the locked development dependencies. PHP has no Composer runtime dependency tree. This is not an OS/container package vulnerability scan. |
| `python3 tests/browser.py` | **Passed in Chromium:** responsive pages, authoring, assignment/rubric/certificate flow, sandboxed SCORM, MFA and session revocation. |
| `PREVIEW_BROWSER=1 python3 tests/admin-preview.py` | **Passed:** administrator preview opens later content without writing progress; learner sequence restrictions remain. |
| Docker image build and `tests/docker-http.py` | **Passed:** official PHP 8.3.37/Apache image builds; first installation, administrator login and readiness page work in a disposable localhost container. |
| `php installer/preflight.php --production` | **Passed locally:** PHP 8.4.28 meets the security floor. Optional ZIP, DOM/SimpleXML and Intl extensions are absent locally; archive/XML fallback paths are used there. The container bundles ZIP/DOM/SimpleXML. The host's small CLI upload limits require adjustment for real imports. |

The new checks exercise boundaries and concurrent use rather than just matching
implementation text. The HTTP test server disables opcode caching to make its
intentional configuration changes deterministic. Production configuration changes
should follow the host's PHP/OPcache reload procedure.

The added PHP 8.5 CI job also exposed deprecated `imagedestroy()` calls during
badge generation. Badge, avatar and PDF code now releases GD object references
with `unset()` instead. The existing certificate/browser workflows cover those
paths; PHP 8.5 CI checks that requests emit no deprecation diagnostics.

## Deployment gates

1. **Validate the actual host.** Serve only `sapiqo/public/`; keep persistent data,
   keys, backups and courses outside the document root. Use a maintained patched
   PHP runtime, HTTPS, a canonical `public_url`, exact trusted proxy peers, and
   secure cookies. Test that private files/dotfiles cannot be fetched and that
   proxy headers, redirects, HSTS and upload limits behave correctly over the
   real ingress. The preflight command alone does not test these conditions.
2. **Set the account policy.** Enable MFA for every administrator, rotate legacy
   full-scope or orphaned API keys, and establish a verified recovery process.
   Prefer closed self-registration for an institutional installation. Public
   registration does not verify email ownership and is not designed to resist
   signup floods without ingress controls. Manager accounts must be trusted to
   administer the global learner records within their granted scopes.
3. **Prove recovery.** Restore an encrypted/protected full backup to a different
   host, including course files, database, configuration and MFA/LTI keys. Record
   recovery point/time objectives, retention, restore ownership, and an off-host
   copy. Stop writers for a consistent database-and-files capture. Automated
   round trips do not replace the organization's recovery drill.
4. **Test only the integrations to be enabled.** Real Google/Microsoft/Clever/
   ClassLink/Rhythm, LTI platform launches and AGS passback, SMTP TLS and inbox
   delivery were not exercised with organizational credentials. Leave each
   unverified integration disabled. Restrict outbound network access to expected
   services; generic integration HTTP requests are distinct from the pinned
   public-media-fetch helper.
5. **Measure the expected workload.** Eight-worker contention verifies specific
   atomic operations; it does not establish concurrent-user capacity. Load-test
   login, quizzes, reporting, media and imports at projected demand. Set ingress
   rate/body/time limits, PHP-FPM/Apache worker limits, disk quotas, monitoring,
   alerts and database capacity. The shipped large-upload/unlimited-execution
   defaults need an operator decision for an internet-facing service.
6. **Deploy reproducibly.** Stage the exact reviewed revision, freeze writers
   during upgrades, keep a known-good release and database backup, and test
   rollback on the target infrastructure. The web updater merges files and is
   not an atomic deployment system; obsolete files can remain. Keep unsigned
   updates disabled. Existing downloaded releases must be rebuilt/distributed
   from corrected source before claiming they contain these fixes.

## Residual limitations and architectural risks

- Organizations and groups share a global learner directory, course catalog and
  user record model. These are administrative scopes, not independently isolated
  tenants. Do not promise hostile-tenant isolation; use separate deployments for
  organizations needing that boundary. A manager with permitted access to a
  shared learner can still affect that learner's global profile/enrollments.
- Course developers hold global authoring capability. Imported active content is
  sandboxed, but package compatibility and parser coverage are limited. Test real
  packages and retain trusted import sources. SCORM completion and scores are
  browser assertions; they are unsuitable as tamper-proof high-stakes assessment
  evidence. Native quizzes grade on the server.
- MFA is opt-in, the password minimum remains eight characters, and there is no
  comprehensive per-route abuse limit. Stronger institutional policies and edge
  controls remain necessary. API counters and login throttles are not an atomic
  distributed rate-limiting service.
- nginx/X-Accel, Apache X-Sendfile, Windows/IIS, real-provider interoperability,
  sustained load and an organization-specific accessibility/privacy review remain
  unverified. Local browser testing covers Chromium, not every supported browser.
- Runtime and OS patching, signing-key custody, secret rotation, backup access and
  production monitoring remain deployment responsibilities. No blanket claim of
  absence of further vulnerabilities is made.

Once the host, account/recovery policy, enabled integrations, recovery drill and
capacity gates have evidence, a limited production cohort is a reasonable next
step. Expand only after observing that cohort and resolving any operational issues.
