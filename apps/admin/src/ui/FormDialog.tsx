import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from './Button.js';
import { Dialog } from './Dialog.js';
import { Notice } from './Notice.js';

/**
 * A create or edit form in a dialog. The submit button sits in the dialog's
 * footer and is tied to the form by `form=`, so Enter in a field submits too.
 * Closing is the caller's call: it closes only once the work succeeded, so a
 * refusal leaves the typed values in place.
 */
export function FormDialog({
  open,
  title,
  submitLabel,
  busy,
  error,
  variant,
  onClose,
  onSubmit,
  children
}: {
  open: boolean;
  title: string;
  submitLabel: string;
  busy: boolean;
  /** A refusal to show inside the dialog, which covers the page's own notice. */
  error?: string | undefined;
  variant?: 'center' | 'drawer';
  onClose: () => void;
  onSubmit: () => void;
  children: ReactNode;
}) {
  const formId = useId();
  // `error` is the console's last refusal, whichever form earned it. Shown only
  // once this one has been submitted since it opened.
  const [submitted, setSubmitted] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    setSubmitted(false);
  }
  return (
    <Dialog
      open={open}
      title={title}
      variant={variant ?? 'center'}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button type="submit" form={formId} busy={busy}>
            {submitLabel}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="rs-form"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          setSubmitted(true);
          onSubmit();
        }}
      >
        {submitted && error ? <Notice tone="danger">{error}</Notice> : null}
        {children}
      </form>
    </Dialog>
  );
}
