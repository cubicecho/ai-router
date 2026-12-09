import { List } from '@/components/list';
import { ListItem } from '@/components/list-item';
import { PasswordInput } from '@/components/password-input';
import { Button } from '@/components/ui/button';
import { bindToForm, type FieldProps, FieldWrapper, splitProps, useFieldContext } from '@/components/ui/form';
import { SecretAction, type StoredSecret } from '@/servers/server-draft';

/** What the stored secrets' rows are given besides the field's own props. */
interface StoredSecretsControlProps {
  /** What one is called: "header", "variable". */
  what: string;
}

/** The field's props: its label and description, and what one secret is called. */
export type StoredSecretsFieldProps = FieldProps & StoredSecretsControlProps;

/** What a stored value is shown as: it is never served, so this says only that one is there. */
const MASK = '••••••••';

/**
 * A row per stored name, each kept, replaced with a new value or removed on its own.
 *
 * @param props - What one secret is called.
 * @returns The rows.
 */
function StoredSecretsControl({ what }: StoredSecretsControlProps) {
  const field = useFieldContext<StoredSecret[]>();
  const secrets = field.state.value;
  const change = (name: string, next: Partial<StoredSecret>) =>
    field.handleChange(secrets.map((secret) => (secret.name === name ? { ...secret, ...next } : secret)));
  return (
    <List
      label={`Stored ${what}s`}
      contentSlot={secrets.map(({ name, action, value }) => {
        const keep = () => change(name, { action: SecretAction.Keep, value: '' });
        return (
          <ListItem
            key={name}
            title={name}
            titleClassName="font-mono"
            description={
              action === SecretAction.Replace ? (
                <PasswordInput
                  aria-label={`New value of ${name}`}
                  showLabel={`Show the new value of ${name}`}
                  hideLabel={`Hide the new value of ${name}`}
                  value={value}
                  onChangeText={(text) => change(name, { value: text })}
                  onBlur={field.handleBlur}
                  autoFocus
                />
              ) : action === SecretAction.Keep ? (
                <span className="font-mono" title="Stored, and never shown">
                  {MASK}
                </span>
              ) : (
                'Removed when saved'
              )
            }
            actionSlot={
              action === SecretAction.Keep ? (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => change(name, { action: SecretAction.Replace })}
                    aria-label={`Replace ${name}`}
                    content="Replace"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => change(name, { action: SecretAction.Remove, value: '' })}
                    aria-label={`Remove ${name}`}
                    content="Remove"
                  />
                </>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={keep}
                  aria-label={`Keep the stored ${name}`}
                  content={action === SecretAction.Replace ? 'Keep stored' : 'Undo'}
                />
              )
            }
          />
        );
      })}
    />
  );
}

/**
 * The stored names of a server's headers or environment, as a field: a row each.
 *
 * @param props - The field's label and description, and what one secret is called.
 * @returns The field.
 */
function StoredSecretsFieldView(props: StoredSecretsFieldProps) {
  const [fieldProps, control] = splitProps(props);
  return <FieldWrapper asGroup {...fieldProps} controlSlot={<StoredSecretsControl {...control} />} />;
}

/** The stored secrets, bound to a form field holding them as one list. */
export const StoredSecretsField = bindToForm<StoredSecretsFieldProps, StoredSecret[]>(
  StoredSecretsFieldView,
  'StoredSecretsField',
);
