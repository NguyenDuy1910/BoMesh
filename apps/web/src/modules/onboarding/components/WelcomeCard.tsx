"use client";

import { Button, Modal } from "@heroui/react";
import { Sparkles } from "lucide-react";
import { useEffect, useState } from "react";

import { startTour, useShellOverlays } from "@/components/shell/overlays";
import { markWelcomeSeen, tourLength, welcomeSeen } from "@/components/shell/tour";
import { onboardingText } from "@/i18n/messages/onboarding";
import { plural } from "@/lib/format";
import { useMessages } from "@/lib/i18n";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";

import { useOnboarding } from "../model";

/** The landing still drawing its first load (skeletons, busy regions) or a dialog already open: the card waits. */
const BUSY = "#scroll .skeleton, #scroll [aria-busy='true'], [role='dialog']";
/** How long the card waits for the landing to settle (100 ms ticks) before giving up for this visit. */
const MAX_TRIES = 100;

/**
 * A new member's first visit to the landing (preview `M['onb-welcome']`, docs/NEW_CHAT.md › Welcome and product tour): one
 * onboarding entry, by choice. The shell mounts it on the landing (Knowledge); it opens once the page has finished loading,
 * when nothing else is open and the person hasn't answered it in this workspace on this device. It says how many steps the
 * tour has and also confirms joining (joining shows no toast of its own, `welcomesOnArrival`). Later and Escape are an
 * answer; Take a quick tour opens New chat and starts the tour there, which counts as one once it ends. Getting started's
 * "Take the tour" and Help › Product tour bring the tour back any time.
 */
export function WelcomeCard() {
  const t = useMessages(onboardingText).welcome;
  const { workspace, id } = useWorkspace();
  const user = useSession()?.user.name;
  const { open, tour } = useShellOverlays();
  const [due, setDue] = useState(false);
  const [shown, setShown] = useState(false);
  /** The tour's step count, taken when the card opens. */
  const [steps, setSteps] = useState(0);

  useEffect(() => setDue(!!user && !welcomeSeen(user, id)), [user, id]);
  const onboarding = useOnboarding({ enabled: due });
  const ready = due && onboarding.home.isSuccess && onboarding.isNew;
  const { startOpen } = onboarding;

  useEffect(() => {
    if (!ready || shown || open || tour) return;
    let tries = 0;
    let timer = 0;
    const wait = () => {
      if (!document.querySelector(BUSY)) {
        setSteps(tourLength(startOpen));
        setShown(true);
      } else if (tries++ < MAX_TRIES) timer = window.setTimeout(wait, 100);
    };
    timer = window.setTimeout(wait, 100);
    return () => window.clearTimeout(timer);
  }, [ready, shown, open, tour, startOpen]);

  const later = () => {
    markWelcomeSeen(user, id);
    setDue(false);
    setShown(false);
  };
  const takeTour = () => {
    setDue(false);
    setShown(false);
    startTour();
  };

  return (
    <Modal.Backdrop isOpen={shown} isDismissable={false} onOpenChange={(o) => !o && later()}>
      <Modal.Container size="sm">
        <Modal.Dialog>
          <Modal.Header>
            <Modal.Icon aria-hidden>
              <Sparkles className="i" />
            </Modal.Icon>
            <div className="grow min-w-0">
              <Modal.Heading>{t.title({ workspace: workspace.displayName ?? "" })}</Modal.Heading>
            </div>
          </Modal.Header>
          <Modal.Body>
            <p className="muted">{t.body}</p>
          </Modal.Body>
          <Modal.Footer>
            <span className="modal__footer-start">{plural(steps, "step")}</span>
            <Button variant="tertiary" onPress={later}>
              {t.later}
            </Button>
            <Button variant="primary" onPress={takeTour} autoFocus>
              {t.tour}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
