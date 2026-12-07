import { bindToForm } from '@/components/ui/form';
import { KeyValueField, type KeyValueFieldProps } from '@/components/ui/key-value-field';
import type { KeyValueRow } from '@/lib/key-value';

/** Name and value rows (env vars, headers), bound to a form field holding them as one list. */
export const KeyValueRowsField = bindToForm<KeyValueFieldProps, KeyValueRow[]>(KeyValueField, 'KeyValueRowsField');
