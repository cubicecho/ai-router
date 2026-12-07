import type { ComponentType, ReactNode } from 'react';
import { FormElement } from '@/components/ui/form-element';
import type { SlotNode } from '@/lib/utils';

/** The parts of a `useAppForm` form the wrapper reads. */
interface WrappedForm {
  /** Gives the parts the form from context, so the footer's `form.SubmitButton` finds it. */
  AppForm: ComponentType<{ children?: ReactNode }>;
  handleSubmit: () => unknown;
}

/**
 * Builds a `DialogLayout`'s (or a `CardLayout`'s) `wrapperSlot` that puts the header, body and footer inside one form.
 *
 * @param form - The dialog's form, from `useAppForm`.
 * @returns The `wrapperSlot` function: the parts in `form.AppForm` and a `FormElement` that submits on Enter.
 */
export function formWrapperSlot(form: WrappedForm) {
  return (parts: SlotNode, { className }: { className: string }) => (
    <form.AppForm>
      <FormElement onSubmit={() => form.handleSubmit()} className={className}>
        {parts}
      </FormElement>
    </form.AppForm>
  );
}
