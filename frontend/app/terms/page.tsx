import type { Metadata } from "next";
import LegalPage from "@/components/LegalPage";

export const metadata: Metadata = {
  title: "Terms of Service — nannex",
  description:
    "The terms governing accounts, workspaces, roles and acceptable use of nannex.",
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service" updated="13 December 2026">
      <p>
        These Terms of Service govern your use of nannex (“the service”). By creating
        an account or using a workspace, you agree to these terms.
      </p>

      <h2>The service</h2>
      <p>
        nannex provides team collaboration features — chat, meetings, boards, tasks,
        documents and files — organised into workspaces. A workspace owner administers
        their workspace, decides who can join, and creates roles that control what
        members may do.
      </p>

      <h2>Accounts</h2>
      <ul>
        <li>You must provide a valid email address you can access — verification codes are sent to it.</li>
        <li>You are responsible for keeping your password secret and for activity under your account.</li>
        <li>One account can belong to many workspaces, with a different username and role in each.</li>
        <li>Workspace owners are responsible for managing their members, roles and invitations.</li>
      </ul>

      <h2>Acceptable use</h2>
      <p>You agree not to:</p>
      <ul>
        <li>use the service for unlawful purposes or to store or share illegal content;</li>
        <li>attempt to access workspaces, accounts or data you are not a member of, or to bypass permission checks;</li>
        <li>send spam, bulk unsolicited invitations, or abuse email/code sending limits;</li>
        <li>upload malware or content that infringes others&apos; rights.</li>
      </ul>

      <h2>Your content</h2>
      <p>
        You retain ownership of the content you create. You grant the service a licence
        to store and display that content as needed to operate the workspace for its
        members. Workspace owners control their workspace&apos;s content and may delete
        it at any time.
      </p>

      <h2>Availability and liability</h2>
      <p>
        The service is provided “as is”, without warranties of any kind. We aim for
        reliable operation but do not guarantee uninterrupted availability, and to the
        maximum extent permitted by law we are not liable for indirect or consequential
        damages arising from use of the service.
      </p>

      <h2>Suspension and termination</h2>
      <p>
        Workspace owners can suspend or remove members from their workspace. Accounts
        that misuse the service may be suspended. You may delete your account at any
        time from Settings.
      </p>

      <h2>Changes to these terms</h2>
      <p>
        If these terms change materially, the updated version will be posted on this
        page with a new “Last updated” date. Continuing to use the service after a
        change means you accept the updated terms.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about these terms can be raised with the owner of your workspace or
        through the support contact for your deployment.
      </p>
    </LegalPage>
  );
}
