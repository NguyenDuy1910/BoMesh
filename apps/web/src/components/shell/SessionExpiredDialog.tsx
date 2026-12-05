"use client";

import { Modal } from "@heroui/react";
import { Clock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { toast } from "@/components/ui/Toast";
import { messages } from "@/i18n/messages";
import type { StoredSession } from "@/lib/session";
import { signOut } from "@/modules/auth/api";
import { SignInForm } from "@/modules/auth/components/SignInForm";

/**
 * "Your session expired" over the page that stays open (preview `M.sessionExpired`).
 * Signing in stores the new session; `lib/session.ts` watchers do the rest: the same
 * person resumes here (queries refetch, the dialog closes), another account reloads
 * the landing (ShellGate). Not dismissable: signing in or Sign out (back to where BoMesh
 * opens) are the ways on.
 */
export function SessionExpiredDialog({ session }: { session: StoredSession | null }) {
  const router = useRouter();
  // The form stays filled in while the dialog animates closed after a successful sign-in.
  const [shown, setShown] = useState(session);
  if (session && session !== shown) setShown(session);

  function leave() {
    void signOut().then(() => {
      router.replace("/");
      toast(messages.auth.signedOut, { tone: "accent" });
    });
  }

  return (
    <Modal.Backdrop isOpen={session !== null} isDismissable={false} isKeyboardDismissDisabled>
      <Modal.Container size="sm" placement="auto">
        <Modal.Dialog className="au-reauth">
          <Modal.Header>
            <div className="row gap-12">
              <Modal.Icon className="au-reauth__icon">
                <Clock className="i" aria-hidden />
              </Modal.Icon>
              <div className="grow">
                <Modal.Heading>Phiên đăng nhập đã hết hạn</Modal.Heading>
                <p className="modal__description">Đăng nhập lại để làm tiếp từ chỗ bạn dừng. Trang này vẫn được giữ nguyên.</p>
              </div>
            </div>
          </Modal.Header>
          <Modal.Body>
            {shown ? (
              <SignInForm key={shown.name} initialId={shown.user.email || shown.user.username} onSignedIn={() => undefined} />
            ) : null}
            <p className="au-foot">
              <button type="button" className="link link-button" onClick={leave}>
                Đăng xuất
              </button>
            </p>
          </Modal.Body>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
