import React, { useEffect, useRef, useState } from 'react';
import { TourName } from '@library/contracts';
import { BookOpen, CalendarCheck, CalendarDays, Clock, Heart, IdCard, LucideIcon, Settings, Wrench } from 'lucide-react';
import { useDeskOptions } from '../receipts/useDeskOptions';
import { usePreferences } from '../preferences/usePreferences';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';

interface Step {
  icon: LucideIcon;
  title: string;
  text: string;
}

const TOURS: Record<TourName, Step[]> = {
  reader: [
    { icon: BookOpen, title: 'Find a book', text: 'Search the catalog by title, author or ISBN. If all copies are out, place a hold and you are told when it is your turn.' },
    { icon: Clock, title: 'My Loans & Holds', text: 'See what you have and when it is due, and renew it. Fines are shown here too.' },
    { icon: Heart, title: 'Keep a list', text: 'Tap the heart on a book you would like to read. You hear about it when it is back on the shelf.' },
    { icon: IdCard, title: 'Your card', text: 'Your library card is on your phone. Show its code at the desk to borrow.' },
    { icon: CalendarDays, title: 'Join in', text: 'Sign up for events, take part in reading challenges, or suggest a book the library should buy.' },
  ],
  staff: [
    { icon: CalendarCheck, title: 'Start with Today', text: 'What is due, overdue and ready to collect, in one place. Every number opens its list.' },
    { icon: Clock, title: 'At the desk', text: 'Press F2 to check out a book and F3 to take one back, wherever you are. Scan a card first to see who is standing in front of you.' },
    { icon: BookOpen, title: 'Find anything', text: 'Ctrl+K finds a member, a book or a copy. Press ? for all shortcuts, and change them under My Account.' },
    { icon: Wrench, title: 'Look after the collection', text: 'Copy Care has worn copies, stocktakes and magazines. Copy Inventory prints labels and changes many copies at once.' },
    { icon: Settings, title: 'Make it yours', text: 'Owners and admins set lending rules, opening hours, receipts and more under Branch Settings.' },
  ],
};

/** Shows someone around the first time they open a library: skipped or finished, it doesn't come back by itself. */
export const WelcomeTour: React.FC<{ name: TourName }> = ({ name }) => {
  const { preferences, save } = usePreferences();
  const due = !!preferences && !preferences.toursDone?.includes(name);
  const { data: options } = useDeskOptions(due);
  const [step, setStep] = useState(0);
  const nextRef = useRef<HTMLButtonElement>(null);
  const showing = due && !!options?.tour;
  useEffect(() => {
    if (showing) nextRef.current?.focus();
  }, [showing]);
  if (!showing) return null;
  const steps = TOURS[name];
  const { icon: Icon, title, text } = steps[step];
  const finish = () => save({ toursDone: [...(preferences.toursDone ?? []), name] });
  const last = step === steps.length - 1;
  return (
    <Dialog
      isOpen
      onClose={finish}
      size="sm"
      title={step === 0 ? 'Welcome! A quick look around' : 'A quick look around'}
      footer={
        <>
          {!last && (
            <Button variant="ghost" onClick={finish}>
              Skip
            </Button>
          )}
          {step > 0 && <Button onClick={() => setStep(step - 1)}>Back</Button>}
          <button ref={nextRef} type="button" className="btn primary" onClick={last ? finish : () => setStep(step + 1)}>
            {last ? 'Done' : 'Next'}
          </button>
        </>
      }
    >
      <div className="tour-step" aria-live="polite">
        <Icon size={28} aria-hidden="true" />
        <h3>{title}</h3>
        <p>{text}</p>
        <small>
          {step + 1} of {steps.length}
        </small>
      </div>
    </Dialog>
  );
};
