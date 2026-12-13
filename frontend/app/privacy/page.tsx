import type { Metadata } from "next";
import LegalPage from "@/components/LegalPage";

export const metadata: Metadata = {
  title: "Privacy Policy — nannex",
  description:
    "How nannex collects, uses, stores and protects your account and workspace data.",
};

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" updated="13 December 2026">
      <p>
        This Privacy Policy explains what information nannex (“the service”) collects
        when you create an account or use a workspace, how that information is used,
        and the choices you have. By creating an account you agree to this policy.
      </p>

      <h2>Information we collect</h2>
      <ul>
        <li>
          <strong>Account information:</strong> your name, email address and a securely
          hashed password. If you sign up with an email code, we store a hash of that
          code, never the code itself.
        </li>
        <li>
          <strong>Workspace content:</strong> messages, files, documents, meetings,
          tasks, boards and other content you create or upload in a workspace, plus
          your per-workspace username, role and preferences.
        </li>
        <li>
          <strong>Technical information:</strong> browser type, language and time zone
          (sent at sign-up), and security logs such as failed sign-in attempts used to
          protect accounts against abuse.
        </li>
      </ul>

      <h2>How we use information</h2>
      <ul>
        <li>To provide the service: sign-in, workspace access, messaging, and delivering emails (verification, invitations, password resets).</li>
        <li>To enforce workspace permissions, so members only see content their role allows.</li>
        <li>To keep accounts secure: rate limiting, sign-in lockouts, and session revocation.</li>
        <li>We do not sell your personal information, and we do not use your workspace content for advertising.</li>
      </ul>

      <h2>Storage</h2>
      <p>
        Account and workspace data is stored in the deployment&apos;s database, and
        uploaded files in the deployment&apos;s configured object storage (for example
        S3-compatible storage). Email is sent through the deployment&apos;s configured
        mail provider. Security tokens (password-reset and verification links) are
        stored hashed and expire automatically.
      </p>

      <h2>Sharing</h2>
      <p>
        Content you post in a workspace is visible to members of that workspace
        according to its permissions. We share information only with the infrastructure
        providers needed to run the service (database, storage, email delivery), or
        when required by law.
      </p>

      <h2>Cookies and local storage</h2>
      <p>
        The service stores your sign-in session token in a cookie and browser local
        storage so you stay signed in, plus small preferences such as your active
        workspace and time zone. We do not use advertising or third-party tracking
        cookies.
      </p>

      <h2>Retention and deletion</h2>
      <ul>
        <li>You can delete your account from Settings. Deleting an account removes your personal data; content you created in shared workspaces is kept, detached from your account, unless you delete the workspace.</li>
        <li>Workspace owners can delete a workspace and its content at any time from Workspace Settings.</li>
        <li>Security logs are kept only as long as needed to protect the service.</li>
      </ul>

      <h2>Your choices</h2>
      <p>
        You can update your profile, change your sign-in email and password, download
        or delete your files, leave any workspace, or delete your account at any time
        from Settings. For anything else, contact the owner of your workspace or the
        support contact for your deployment.
      </p>

      <h2>Changes to this policy</h2>
      <p>
        If this policy changes materially, the updated version will be posted on this
        page with a new “Last updated” date. Continuing to use the service after a
        change means you accept the updated policy.
      </p>
    </LegalPage>
  );
}
