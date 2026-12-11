import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import {
  DeleteProviderDocument,
  type ProviderFieldsFragment,
  type ProviderModelListFieldsFragment,
} from '@/__generated__/graphql';
import { ConfirmButton } from '@/components/confirm-button';
import { DialogLayout } from '@/components/dialog-layout';
import { ListItem } from '@/components/list-item';
import { LoadError } from '@/components/load-state';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/toast';
import { formatCount, joinStats } from '@/lib/format';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { testOutcome } from '@/lib/test-outcome';
import { ModelListSkipBadge, modelListSummary } from '@/providers/model-list-skip';
import { ProviderTestResult } from '@/providers/provider-test';
import { PROVIDERS_QUERY_KEYS } from '@/providers/query-keys';
import { useProviderTest } from '@/providers/use-provider-test';

/** What a provider's row is given. */
export interface ProviderRowProps {
  provider: ProviderFieldsFragment;
  /** Its models as `/v1/models` sees them; undefined while they load. */
  modelList: ProviderModelListFieldsFragment | undefined;
  /** Opens the edit dialog on it. */
  onEdit: () => void;
}

/**
 * One provider: its address, whether it has a key, its models on `/v1` or why they are left out (what a test
 * answered, once tested), and Test, Edit and Delete.
 *
 * @param props - The provider, its model list and its edit.
 * @returns The row, and the test's dialog.
 */
export function ProviderRow({ provider, modelList, onEdit }: ProviderRowProps) {
  const invalidate = useInvalidate();
  const toast = useToast();
  const [isShowingTest, setIsShowingTest] = useState(false);
  const test = useProviderTest(provider.id);
  const remove = useMutation({
    mutationFn: () => request(DeleteProviderDocument, { id: provider.id }),
    meta: { success: 'Deleted' },
    onSuccess: () => void invalidate(PROVIDERS_QUERY_KEYS.all),
  });
  const runTest = async () => {
    setIsShowingTest(true);
    const { data: answer } = await test.refetch();
    if (answer !== undefined) {
      const { message, tone } = testOutcome(provider.name, answer, answer.models.length, 'model');
      toast(message, tone);
    }
  };
  const tested =
    test.data === undefined ? null : test.data.ok ? formatCount(test.data.models.length, 'model') : 'Test failed';

  return (
    <>
      <ListItem
        title={provider.name}
        titleClassName="font-mono"
        description={joinStats(
          provider.baseUrl,
          provider.hasApiKey ? 'Key set' : 'No key',
          tested ?? modelListSummary(modelList),
        )}
        meta={<ModelListSkipBadge list={modelList} />}
        actionSlot={
          <>
            <Button
              variant="outline"
              size="sm"
              loading={test.isFetching}
              onClick={() => void runTest()}
              content="Test"
            />
            <Button variant="outline" size="sm" onClick={onEdit} content="Edit" />
            <ConfirmButton
              size="sm"
              title={`Delete ${provider.name}?`}
              description="Every workspace loses its models, and apps calling them get model_not_found. Runners that name them stop working."
              loading={remove.isPending}
              onConfirm={() => remove.mutate()}
              content="Delete"
            />
          </>
        }
      />
      <DialogLayout
        open={isShowingTest}
        onOpenChange={setIsShowingTest}
        title={`${provider.name}'s models`}
        description={`What ${provider.baseUrl}/models answered just now.`}
        loading={test.isFetching}
        contentSlot={
          test.error === null ? (
            test.data === undefined ? null : (
              <ProviderTestResult result={test.data} />
            )
          ) : (
            <LoadError error={test.error} what="the test" onRetry={runTest} />
          )
        }
        footerActionsSlot={(close) => (
          <>
            <Button variant="outline" onClick={() => void runTest()} loading={test.isFetching} content="Test again" />
            <Button onClick={close} content="Done" />
          </>
        )}
      />
    </>
  );
}
